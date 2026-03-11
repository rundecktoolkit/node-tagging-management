import React, { useEffect, useMemo, useRef, useState } from "react";
import cytoscape from "cytoscape";
import {
  applyTagMutationsToInventory,
  buildAdhocUrl,
  buildCreateJobUrl,
  executeAdhocCommand,
  fetchExecutionState,
  fetchProjectResources,
} from "../api/rundeckApi";
import { buildNodeFilter, formatTagLabel, groupNodesByTag, inferNodeType, parseNodeTags } from "../utils/tagParser";
import {
  loadStoredCustomRelations,
  loadStoredCustomTagState,
  saveStoredCustomRelations,
  saveStoredCustomTagState,
} from "../utils/customTagStore";

const MAX_GROUPS_DEFAULT = 120;
const WRITE_BATCH_SIZE = 200;
const MAX_COMPONENTS_IN_GRAPH = 120;
function normalizeTagName(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_.-]/g, "");
}

function hashString(value) {
  let hash = 0;
  const text = String(value || "");
  for (let idx = 0; idx < text.length; idx += 1) {
    hash = (hash * 31 + text.charCodeAt(idx)) >>> 0;
  }
  return hash;
}

function groupLineColor(tag) {
  const hue = hashString(tag) % 360;
  return `hsl(${hue} 52% 46%)`;
}

function relationTag(sourceTag, targetTag) {
  return `relation:${sourceTag}_to_${targetTag}`;
}

function relationId(sourceTag, targetTag) {
  return `rel:${sourceTag}->${targetTag}`;
}

function uniqueById(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function componentNodeId(serviceTag, nodeId) {
  return `component:${serviceTag}:${encodeURIComponent(nodeId)}`;
}

function nodeTypeIcon(node) {
  const type = inferNodeType(parseNodeTags(node));
  if (type === "cloud") return "☁";
  if (type === "switch") return "⇄";
  if (type === "router") return "⤴";
  if (type === "database") return "🗄";
  if (type === "firewall") return "🔥";
  return "▣";
}

const ICON_URI_CACHE = new Map();
function nodeTypeKey(node) {
  return inferNodeType(parseNodeTags(node));
}

function encodeSvgDataUri(svg) {
  const text = String(svg || "");
  try {
    if (typeof window !== "undefined" && typeof window.btoa === "function") {
      return `data:image/svg+xml;base64,${window.btoa(unescape(encodeURIComponent(text)))}`;
    }
  } catch (_error) {
    // fall through to URI encoding
  }
  return `data:image/svg+xml;utf8,${encodeURIComponent(text)}`;
}

function nodeTypeIconDataUri(typeKey, color = "#2d9c45") {
  const safeColor = String(color || "#2d9c45");
  const normalizedType = String(typeKey || "server");
  const cacheKey = `${normalizedType}::${safeColor}`;
  if (ICON_URI_CACHE.has(cacheKey)) return ICON_URI_CACHE.get(cacheKey);

  const shapes = {
    cloud: `<g fill='${safeColor}'><ellipse cx='34' cy='57' rx='13' ry='10'/><ellipse cx='50' cy='50' rx='17' ry='13'/><ellipse cx='66' cy='57' rx='13' ry='10'/><rect x='34' y='57' width='32' height='10' rx='5'/></g>`,
    switch: `<g fill='none' stroke='${safeColor}' stroke-linecap='round' stroke-linejoin='round'><path d='M24 38 H76 M24 62 H76' stroke-width='10'/><path d='M36 26 L22 38 L36 50 M64 50 L78 62 L64 74' stroke-width='8'/></g>`,
    router: `<g fill='none' stroke='${safeColor}' stroke-linecap='round'><circle cx='50' cy='50' r='20' stroke-width='8'/><path d='M50 26 L50 14 M74 50 L86 50 M50 74 L50 86 M26 50 L14 50' stroke-width='7'/></g>`,
    database: `<g fill='none' stroke='${safeColor}' stroke-linejoin='round'><rect x='30' y='24' width='40' height='52' rx='4' stroke-width='7'/><path d='M34 38 H66 M34 50 H66 M34 62 H66' stroke-width='6'/><circle cx='40' cy='32' r='3' fill='${safeColor}' stroke='none'/><circle cx='40' cy='44' r='3' fill='${safeColor}' stroke='none'/><circle cx='40' cy='56' r='3' fill='${safeColor}' stroke='none'/></g>`,
    firewall: `<g><path d='M50 14 C66 32 70 45 62 60 C58 69 52 74 50 86 C46 74 40 69 36 60 C29 45 33 32 50 14 Z' fill='${safeColor}'/><path d='M52 35 C59 44 59 53 52 62 C49 55 42 50 46 41 C47 38 49 36 52 35 Z' fill='#ffffff'/></g>`,
    server: `<g fill='none' stroke='${safeColor}' stroke-linecap='round'><rect x='26' y='28' width='48' height='34' rx='6' stroke-width='7'/><circle cx='38' cy='45' r='4.2' fill='${safeColor}' stroke='none'/><circle cx='48' cy='45' r='4.2' fill='${safeColor}' stroke='none'/><path d='M30 72 H70' stroke-width='8'/></g>`,
  };

  const markup = shapes[normalizedType] || shapes.server;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">${markup}</svg>`;
  const uri = encodeSvgDataUri(svg);
  ICON_URI_CACHE.set(cacheKey, uri);
  return uri;
}

function tagIcon(tag) {
  const t = String(tag || "").toLowerCase();
  if (t.includes("aws") || t.includes("ec2") || t.includes("cloud")) return "☁";
  if (t.includes("network") || t.includes("switch") || t.includes("router")) return "⇄";
  if (t.includes("db") || t.includes("data") || t.includes("postgres")) return "🗄";
  if (t.includes("firewall") || t.includes("security")) return "🔥";
  return "▣";
}

function shortNodeName(node) {
  const raw = String(node?.hostname || node?.nodename || "").trim();
  return raw.length > 24 ? `${raw.slice(0, 21)}...` : raw;
}

function buildClusterLayout(groups, starNodeOverrides = new Map()) {
  if (!groups.length) return [];

  const clusterCenters = clusterCentersForCount(groups.length);
  return groups.map((group, groupIndex) => {
    const center = clusterCenters[groupIndex] || { left: 50, top: 50 };
    const nodes = (group.nodes || []).slice(0, MAX_COMPONENTS_IN_GRAPH);
    const count = nodes.length;
    const compactMode = groups.length >= 3;
    const nodeDiameter = groups.length === 1 ? 72 : groups.length === 2 ? 63 : 51;
    const iconSize = groups.length === 1 ? 40 : groups.length === 2 ? 34 : 28;
    const labelWidth = groups.length === 1 ? 190 : groups.length === 2 ? 160 : 128;
    const centerBoxWidth = groups.length === 1 ? 180 : groups.length === 2 ? 160 : 138;
    const centerBoxHeight = groups.length === 1 ? 110 : groups.length === 2 ? 100 : 88;
    const radiusX =
      groups.length === 1
        ? Math.min(36, 24 + Math.max(0, count - 6) * 1.2)
        : groups.length === 2
          ? Math.min(19, 12 + Math.max(0, count - 4) * 0.55)
          : Math.min(16, 11 + Math.max(0, count - 4) * 0.42);
    const radiusY =
      groups.length === 1
        ? Math.min(32, 22 + Math.max(0, count - 6) * 0.95)
        : groups.length === 2
          ? Math.min(17, 11 + Math.max(0, count - 4) * 0.42)
          : Math.min(14, 10 + Math.max(0, count - 4) * 0.32);

    const starNodes = nodes.map((node, idx) => {
      const overrideKey = `${group.tag}::${node.id}`;
      const override = starNodeOverrides.get(overrideKey);
      const angle = (-Math.PI / 2) + (2 * Math.PI * idx) / Math.max(1, count);
      return {
        node,
        serviceTag: group.tag,
        left: override?.left ?? center.left + Math.cos(angle) * radiusX,
        top: override?.top ?? center.top + Math.sin(angle) * radiusY,
        typeKey: nodeTypeKey(node),
        nodeDiameter,
        iconSize,
        labelWidth,
      };
    });

    return {
      group,
      center,
      nodes: starNodes,
      centerBoxWidth,
      centerBoxHeight,
      compactMode,
    };
  });
}

function clusterCentersForCount(count) {
  if (count <= 0) return [];
  if (count === 1) return [{ left: 50, top: 50 }];
  if (count === 2) {
    return [
      { left: 28, top: 50 },
      { left: 72, top: 50 },
    ];
  }
  if (count === 3) {
    return [
      { left: 50, top: 24 },
      { left: 25, top: 73 },
      { left: 75, top: 73 },
    ];
  }
  if (count === 4) {
    return [
      { left: 28, top: 28 },
      { left: 72, top: 28 },
      { left: 28, top: 72 },
      { left: 72, top: 72 },
    ];
  }

  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const xStep = cols === 1 ? 0 : 54 / (cols - 1);
  const yStep = rows === 1 ? 0 : 48 / (rows - 1);
  const centers = [];
  for (let idx = 0; idx < count; idx += 1) {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    centers.push({
      left: 23 + col * xStep,
      top: 26 + row * yStep,
    });
  }
  return centers;
}

function nodeOs(node) {
  return (
    node?.attributes?.os ||
    node?.attributes?.osName ||
    node?.attributes?.operatingsystem ||
    node?.attributes?.platform ||
    "unknown"
  );
}

function nodeProvider(node) {
  return (
    node?.attributes?.provider ||
    node?.attributes?.cloud ||
    node?.attributes?.vendor ||
    "unknown"
  );
}

function nodeAddress(node) {
  return (
    node?.attributes?.ip ||
    node?.attributes?.ipv4 ||
    node?.attributes?.ipv6 ||
    node?.attributes?.address ||
    node?.attributes?.host ||
    node?.hostname ||
    node?.nodename ||
    ""
  );
}

function extractImportedRelations(nodes) {
  const edges = [];
  nodes.forEach((node) => {
    parseNodeTags(node).forEach((tag) => {
      const match = tag.match(/^relation:([a-z0-9_.-]+)_to_([a-z0-9_.-]+)$/);
      if (!match) return;
      const sourceTag = match[1];
      const targetTag = match[2];
      edges.push({
        id: relationId(sourceTag, targetTag),
        sourceTag,
        targetTag,
        createdByUser: false,
        createdAt: new Date().toISOString(),
      });
    });
  });
  return uniqueById(edges);
}

function computeMutations(relationEdges, groupsByTag) {
  const mutationByNodeId = new Map();

  relationEdges.forEach((edge) => {
    const src = groupsByTag.get(edge.sourceTag) || [];
    const dst = groupsByTag.get(edge.targetTag) || [];
    const impacted = [...src, ...dst];
    const addTags = [edge.sourceTag, edge.targetTag, relationTag(edge.sourceTag, edge.targetTag)];

    impacted.forEach((node) => {
      const currentTags = new Set(parseNodeTags(node));
      const toAdd = addTags.filter((tag) => !currentTags.has(tag));
      if (toAdd.length === 0) return;

      const prev = mutationByNodeId.get(node.id) || {
        nodeId: node.id,
        nodename: node.nodename,
        hostname: node.hostname,
        username: node.username,
        attributes: node.attributes || {},
        currentTags: [...currentTags],
        addTags: new Set(),
      };
      toAdd.forEach((tag) => prev.addTags.add(tag));
      mutationByNodeId.set(node.id, prev);
    });
  });

  return [...mutationByNodeId.values()].map((item) => {
    const nextTags = [...new Set([...item.currentTags, ...item.addTags])].sort();
    return {
      ...item,
      addTags: [...item.addTags].sort(),
      nextTags,
    };
  });
}

function buildPatchBundle(project, mutations) {
  const json = {
    project,
    generatedAt: new Date().toISOString(),
    mutations: mutations.map((m) => ({
      nodename: m.nodename,
      hostname: m.hostname,
      addTags: m.addTags,
      nextTags: m.nextTags,
    })),
  };

  const xmlBody = mutations
    .map((m) => {
      const attrs = [
        `name="${m.nodename}"`,
        `hostname="${m.hostname}"`,
        `username="${m.username || ""}"`,
        `tags="${m.nextTags.join(",")}"`,
      ].join(" ");
      return `  <node ${attrs} />`;
    })
    .join("\n");

  return {
    jsonText: JSON.stringify(json, null, 2),
    xmlText: `<?xml version="1.0" encoding="UTF-8"?>\n<project>\n${xmlBody}\n</project>\n`,
  };
}

export default function NodesRelationsView({ project }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [nodes, setNodes] = useState([]);
  const [customGroups, setCustomGroups] = useState(new Set());
  const [customTagsByNodeId, setCustomTagsByNodeId] = useState(new Map());
  const [relationEdges, setRelationEdges] = useState([]);
  const [newGroupName, setNewGroupName] = useState("");
  const [maxGroups, setMaxGroups] = useState(MAX_GROUPS_DEFAULT);
  const [selectedGroupTag, setSelectedGroupTag] = useState("");
  const [focusedGroupTags, setFocusedGroupTags] = useState(new Set());
  const [selectedNodeIds, setSelectedNodeIds] = useState(new Set());
  const [selectedEdgeId, setSelectedEdgeId] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [pendingMutations, setPendingMutations] = useState([]);
  const [writeProgress, setWriteProgress] = useState(null);
  const [writeResult, setWriteResult] = useState(null);
  const [fallbackPatch, setFallbackPatch] = useState(null);
  const [dragSourceService, setDragSourceService] = useState("");
  const [dragSourceNodeId, setDragSourceNodeId] = useState("");
  const [serviceDropTarget, setServiceDropTarget] = useState("");
  const [hoveredComponent, setHoveredComponent] = useState(null);
  const [clickedComponent, setClickedComponent] = useState(null);
  const [componentActionTarget, setComponentActionTarget] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [starView, setStarView] = useState({ scale: 1, x: 0, y: 0 });
  const [contextMenu, setContextMenu] = useState(null);
  const [graphMenuOpen, setGraphMenuOpen] = useState(false);
  const [layoutMode, setLayoutMode] = useState("central");
  const [pingStatusByNodeId, setPingStatusByNodeId] = useState(new Map());
  const [relationsHydrated, setRelationsHydrated] = useState(false);
  const [starDragTargetTag, setStarDragTargetTag] = useState("");
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const containerRef = useRef(null);
  const cyMountRef = useRef(null);
  const cyRef = useRef(null);
  const starSceneRef = useRef(null);
  const dragRef = useRef(null);
  const panRef = useRef(null);
  const focusedClusterLayoutRef = useRef([]);
  const moveNodesBetweenServicesRef = useRef(null);
  const connectNodesToGroupRef = useRef(null);
  const [starNodeOverrides, setStarNodeOverrides] = useState(new Map());

  function snapshotDiagramState() {
    return {
      customGroups: [...customGroups],
      customTagsByNodeId: [...customTagsByNodeId.entries()].map(([nodeId, tags]) => [nodeId, [...tags]]),
      relationEdges: relationEdges.map((edge) => ({ ...edge })),
      selectedGroupTag,
      focusedGroupTags: [...focusedGroupTags],
    };
  }

  function restoreDiagramState(snapshot) {
    if (!snapshot) return;
    setCustomGroups(new Set(snapshot.customGroups || []));
    setCustomTagsByNodeId(new Map((snapshot.customTagsByNodeId || []).map(([nodeId, tags]) => [nodeId, [...tags]])));
    setRelationEdges((snapshot.relationEdges || []).map((edge) => ({ ...edge })));
    setSelectedGroupTag(snapshot.selectedGroupTag || "");
    setFocusedGroupTags(new Set(snapshot.focusedGroupTags || []));
  }

  function pushUndoSnapshot() {
    setUndoStack((prev) => [...prev, snapshotDiagramState()]);
    setRedoStack([]);
  }

  function undoLastDiagramAction() {
    setUndoStack((prev) => {
      if (!prev.length) return prev;
      const next = [...prev];
      const snapshot = next.pop();
      setRedoStack((redoPrev) => [...redoPrev, snapshotDiagramState()]);
      restoreDiagramState(snapshot);
      return next;
    });
  }

  function redoLastDiagramAction() {
    setRedoStack((prev) => {
      if (!prev.length) return prev;
      const next = [...prev];
      const snapshot = next.pop();
      setUndoStack((undoPrev) => [...undoPrev, snapshotDiagramState()]);
      restoreDiagramState(snapshot);
      return next;
    });
  }

  async function loadNodes(force = true) {
    try {
      setLoading(true);
      const loaded = await fetchProjectResources(project, { force });
      setNodes(loaded);
      const imported = extractImportedRelations(loaded);
      const custom = loadStoredCustomRelations(project);
      setRelationEdges(uniqueById([...imported, ...custom]));
      setRelationsHydrated(true);
      setError("");
    } catch (e) {
      setError(e.message || "Unable to load node relations.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadNodes(true);
  }, [project]);

  useEffect(() => {
    const stored = loadStoredCustomTagState(project);
    setCustomGroups(new Set(stored.tags || []));
    setCustomTagsByNodeId(stored.tagsByNodeId || new Map());
  }, [project]);

  useEffect(() => {
    saveStoredCustomTagState(project, [...customGroups], customTagsByNodeId);
  }, [project, customGroups, customTagsByNodeId]);

  useEffect(() => {
    if (!relationsHydrated) return;
    saveStoredCustomRelations(project, relationEdges);
  }, [project, relationEdges, relationsHydrated]);

  useEffect(() => {
    function onActivated() {
      loadNodes(true);
    }
    window.addEventListener("rnr:tab-activated", onActivated);
    return () => window.removeEventListener("rnr:tab-activated", onActivated);
  }, [project]);

  useEffect(() => {
    function onVisualTagCreated(event) {
      const tag = normalizeTagName(event?.detail?.tag);
      const nodeIds = event?.detail?.nodeIds || [];
      if (!tag) return;

      setCustomGroups((prev) => {
        const next = new Set(prev);
        next.add(tag);
        return next;
      });
      if (!nodeIds.length) return;
      setCustomTagsByNodeId((prev) => {
        const next = new Map(prev);
        nodeIds.forEach((nodeId) => {
          const existing = new Set(next.get(nodeId) || []);
          existing.add(tag);
          next.set(nodeId, [...existing]);
        });
        return next;
      });
    }

    window.addEventListener("rvn:tag-created", onVisualTagCreated);
    return () => window.removeEventListener("rvn:tag-created", onVisualTagCreated);
  }, []);

  useEffect(() => {
    setStarNodeOverrides(new Map());
    setStarView({ scale: 1, x: 0, y: 0 });
  }, [selectedGroupTag]);

  const importedTags = useMemo(() => {
    const set = new Set();
    nodes.forEach((node) => parseNodeTags(node).forEach((tag) => set.add(tag)));
    return set;
  }, [nodes]);

  const effectiveNodes = useMemo(
    () =>
      nodes.map((node) => {
        const merged = new Set(parseNodeTags(node));
        (customTagsByNodeId.get(node.id) || []).forEach((tag) => merged.add(tag));
        return { ...node, tags: [...merged] };
      }),
    [nodes, customTagsByNodeId],
  );

  const groupData = useMemo(() => {
    const grouped = groupNodesByTag(effectiveNodes);
    const map = new Map(grouped.map((g) => [g.tag, g]));

    customGroups.forEach((tag) => {
      if (!map.has(tag)) {
        map.set(tag, {
          tag,
          label: formatTagLabel(tag),
          count: 0,
          nodes: [],
        });
      }
    });

    return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [effectiveNodes, customGroups]);

  const activeGroupTag = useMemo(() => {
    if (selectedGroupTag && groupData.some((group) => group.tag === selectedGroupTag)) {
      return selectedGroupTag;
    }
    return groupData[0]?.tag || "";
  }, [selectedGroupTag, groupData]);

  const focusedTagList = useMemo(() => {
    const set = new Set();
    [...focusedGroupTags].forEach((tag) => {
      if (groupData.some((group) => group.tag === tag)) {
        set.add(tag);
      }
    });
    if (activeGroupTag && !set.size) {
      set.add(activeGroupTag);
    }
    return [...set];
  }, [focusedGroupTags, groupData, activeGroupTag]);

  const focusedTagSet = useMemo(() => new Set(focusedTagList), [focusedTagList]);
  const isFocusedView = focusedTagList.length > 0;
  const isSingleFocusedView = focusedTagList.length === 1;

  useEffect(() => {
    if (!groupData.length) return;
    const selectedStillExists = selectedGroupTag && groupData.some((group) => group.tag === selectedGroupTag);
    if (selectedStillExists) return;
    const first = groupData[0]?.tag;
    if (!first) return;
    setSelectedGroupTag(first);
    setFocusedGroupTags(new Set([first]));
  }, [selectedGroupTag, groupData]);

  useEffect(() => {
    if (layoutMode !== "central") return;
    if (!groupData.length) return;
    const fallbackTag = activeGroupTag || focusedTagList[0] || groupData[0]?.tag;
    if (!fallbackTag) return;
    if (!focusedTagList.length || !focusedTagSet.has(fallbackTag)) {
      setSelectedGroupTag(fallbackTag);
      setFocusedGroupTags(new Set([fallbackTag]));
    }
  }, [layoutMode, focusedTagList, focusedTagSet, activeGroupTag, groupData]);

  const nodeById = useMemo(() => {
    const map = new Map();
    effectiveNodes.forEach((node) => map.set(node.id, node));
    return map;
  }, [effectiveNodes]);

  const groupsByTag = useMemo(() => {
    const map = new Map();
    groupData.forEach((group) => map.set(group.tag, group.nodes || []));
    return map;
  }, [groupData]);

  const filteredGroups = useMemo(() => groupData.slice(0, maxGroups), [groupData, maxGroups]);

  const visibleGroupTags = useMemo(() => new Set(filteredGroups.map((g) => g.tag)), [filteredGroups]);

  const visibleEdges = useMemo(() => {
    if (focusedTagSet.size) {
      return relationEdges.filter(
        (edge) => focusedTagSet.has(edge.sourceTag) && focusedTagSet.has(edge.targetTag),
      );
    }
    return relationEdges.filter(
      (edge) => visibleGroupTags.has(edge.sourceTag) && visibleGroupTags.has(edge.targetTag),
    );
  }, [relationEdges, visibleGroupTags, focusedTagSet]);

  const focusedGroups = useMemo(
    () => groupData.filter((group) => focusedTagSet.has(group.tag)),
    [groupData, focusedTagSet],
  );

  const focusedClusterLayout = useMemo(
    () => buildClusterLayout(focusedGroups, starNodeOverrides),
    [focusedGroups, starNodeOverrides],
  );

  const fallbackCentralGroups = useMemo(() => {
    if (!groupData.length) return [];
    if (focusedGroups.length) return [];
    const fallbackTag = activeGroupTag || groupData[0]?.tag;
    const fallbackGroup = groupData.find((group) => group.tag === fallbackTag) || groupData[0];
    return fallbackGroup ? [fallbackGroup] : [];
  }, [groupData, focusedGroups, activeGroupTag]);

  const renderedClusterLayout = useMemo(
    () => (focusedClusterLayout.length ? focusedClusterLayout : buildClusterLayout(fallbackCentralGroups, starNodeOverrides)),
    [focusedClusterLayout, fallbackCentralGroups, starNodeOverrides],
  );

  useEffect(() => {
    focusedClusterLayoutRef.current = renderedClusterLayout;
  }, [renderedClusterLayout]);

  const focusedStarNodes = useMemo(
    () => renderedClusterLayout.flatMap((cluster) => cluster.nodes),
    [renderedClusterLayout],
  );
  const useStarScene = layoutMode === "central" && renderedClusterLayout.length > 0;

  const spokeOverlay = useMemo(
    () =>
      renderedClusterLayout.flatMap((cluster) =>
        cluster.nodes.map((item) => ({
          id: `${cluster.group.tag}:${item.node.id}`,
          custom: customGroups.has(cluster.group.tag) && !importedTags.has(cluster.group.tag),
          color: groupLineColor(cluster.group.tag),
          x1: cluster.center.left,
          y1: cluster.center.top,
          x2: item.left,
          y2: item.top,
        })),
      ),
    [renderedClusterLayout, customGroups, importedTags],
  );

  const relationOverlay = useMemo(() => {
    if (!renderedClusterLayout.length) return [];
    const centers = new Map(renderedClusterLayout.map((cluster) => [cluster.group.tag, cluster.center]));
    return visibleEdges
      .filter((edge) => centers.has(edge.sourceTag) && centers.has(edge.targetTag))
      .map((edge) => ({
        id: edge.id,
        custom:
          edge.createdByUser ||
          (customGroups.has(edge.sourceTag) && !importedTags.has(edge.sourceTag)) ||
          (customGroups.has(edge.targetTag) && !importedTags.has(edge.targetTag)),
        color: groupLineColor(edge.sourceTag),
        x1: centers.get(edge.sourceTag).left,
        y1: centers.get(edge.sourceTag).top,
        x2: centers.get(edge.targetTag).left,
        y2: centers.get(edge.targetTag).top,
      }));
  }, [renderedClusterLayout, visibleEdges, customGroups, importedTags]);

  useEffect(() => {
    function onMouseMove(event) {
      const drag = dragRef.current;
      const scene = starSceneRef.current;
      const pan = panRef.current;
      if (!scene) return;

      if (pan) {
        setStarView((prev) => ({
          ...prev,
          x: pan.originX + (event.clientX - pan.startX),
          y: pan.originY + (event.clientY - pan.startY),
        }));
        return;
      }

      if (!drag) return;

      const rect = scene.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const left = ((event.clientX - rect.left) / rect.width) * 100;
      const top = ((event.clientY - rect.top) / rect.height) * 100;

      setStarNodeOverrides((prev) => {
        const next = new Map(prev);
        const overrideKey = drag.serviceTag ? `${drag.serviceTag}::${drag.nodeId}` : drag.nodeId;
        next.set(overrideKey, {
          left: Math.max(8, Math.min(92, left)),
          top: Math.max(10, Math.min(90, top)),
        });
        return next;
      });

      const dropTarget = focusedClusterLayoutRef.current.find((cluster) => {
        if (cluster.group.tag === drag.serviceTag) return false;
        const halfWidthPct = (cluster.centerBoxWidth / rect.width) * 50;
        const halfHeightPct = (cluster.centerBoxHeight / rect.height) * 50;
        return (
          left >= cluster.center.left - halfWidthPct &&
          left <= cluster.center.left + halfWidthPct &&
          top >= cluster.center.top - halfHeightPct &&
          top <= cluster.center.top + halfHeightPct
        );
      });
      setStarDragTargetTag(dropTarget?.group.tag || "");
    }

    function onMouseUp(event) {
      const drag = dragRef.current;
      const scene = starSceneRef.current;
      if (drag && scene) {
        const rect = scene.getBoundingClientRect();
        if (rect.width && rect.height) {
          const left = ((event.clientX - rect.left) / rect.width) * 100;
          const top = ((event.clientY - rect.top) / rect.height) * 100;
          const dropTarget = focusedClusterLayoutRef.current.find((cluster) => {
            if (cluster.group.tag === drag.serviceTag) return false;
            const halfWidthPct = (cluster.centerBoxWidth / rect.width) * 50;
            const halfHeightPct = (cluster.centerBoxHeight / rect.height) * 50;
            return (
              left >= cluster.center.left - halfWidthPct &&
              left <= cluster.center.left + halfWidthPct &&
              top >= cluster.center.top - halfHeightPct &&
              top <= cluster.center.top + halfHeightPct
            );
          });

          if (dropTarget) {
            connectNodesToGroupRef.current?.([drag.nodeId], drag.serviceTag, dropTarget.group.tag);
          }
        }
      }
      dragRef.current = null;
      panRef.current = null;
      setStarDragTargetTag("");
    }

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  const elements = useMemo(() => {
    const focusedMode = isFocusedView;

    const serviceGroups = focusedMode
      ? groupData.filter((group) => focusedTagSet.has(group.tag))
      : filteredGroups;

    const nodesEl = serviceGroups.map((group) => ({
      data: {
        id: group.tag,
        label: `${tagIcon(group.tag)} ${formatTagLabel(group.tag)} (${group.count})`,
        count: group.count,
        kind: "service",
        custom: customGroups.has(group.tag) && !importedTags.has(group.tag),
        groupColor: groupLineColor(group.tag),
      },
    }));

    const componentSourceGroups = focusedMode ? serviceGroups : [];

    const componentNodes = componentSourceGroups.flatMap((group) =>
      (group.nodes || []).slice(0, MAX_COMPONENTS_IN_GRAPH).map((node) => ({
        data: {
          id: componentNodeId(group.tag, node.id),
          kind: "component",
          serviceTag: group.tag,
          nodeId: node.id,
          label: shortNodeName(node),
          iconUri: nodeTypeIconDataUri(nodeTypeKey(node), "#2d9c45"),
          groupColor: groupLineColor(group.tag),
          pingStatus: pingStatusByNodeId.get(node.id)?.status || "",
        },
      })),
    );

    const edgesEl = visibleEdges
      .filter((edge) =>
        focusedMode
          ? focusedTagSet.has(edge.sourceTag) && focusedTagSet.has(edge.targetTag)
          : visibleGroupTags.has(edge.sourceTag) && visibleGroupTags.has(edge.targetTag),
      )
      .map((edge) => ({
      data: {
        id: edge.id,
        source: edge.sourceTag,
        target: edge.targetTag,
        label: relationTag(edge.sourceTag, edge.targetTag),
        kind: "relation",
        lineColor: groupLineColor(edge.sourceTag),
        custom:
          edge.createdByUser ||
          (customGroups.has(edge.sourceTag) && !importedTags.has(edge.sourceTag)) ||
          (customGroups.has(edge.targetTag) && !importedTags.has(edge.targetTag)),
      },
      }));

    const componentEdges = componentNodes.map((node) => ({
      data: {
        id: `component-edge:${node.data.serviceTag}:${node.data.nodeId}`,
        source: node.data.serviceTag,
        target: node.data.id,
        kind: "membership",
        lineColor: groupLineColor(node.data.serviceTag),
        custom: customGroups.has(node.data.serviceTag) && !importedTags.has(node.data.serviceTag),
      },
    }));

    const elementsWithPosition = [...nodesEl, ...componentNodes, ...edgesEl, ...componentEdges];
    if (!focusedMode || !useStarScene) return elementsWithPosition;

    const positions = new Map();
    if (isSingleFocusedView && activeGroupTag) {
      positions.set(activeGroupTag, { x: 0, y: 0 });
      componentNodes.forEach((nodeEl, idx) => {
        const angle = (-Math.PI / 2) + (2 * Math.PI * idx) / Math.max(1, componentNodes.length);
        const radius = Math.min(620, 420 + Math.max(0, componentNodes.length - 8) * 18);
        positions.set(nodeEl.data.id, {
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius,
        });
      });
    } else {
      serviceGroups.forEach((group, idx) => {
        const angle = (-Math.PI / 2) + (2 * Math.PI * idx) / Math.max(1, serviceGroups.length);
        const serviceRadiusX = serviceGroups.length === 2 ? 280 : 330;
        const serviceRadiusY = serviceGroups.length === 2 ? 40 : 220;
        const sx = serviceGroups.length === 1 ? 0 : Math.cos(angle) * serviceRadiusX;
        const sy = serviceGroups.length === 1 ? 0 : Math.sin(angle) * serviceRadiusY;
        positions.set(group.tag, { x: sx, y: sy });

        const groupComponents = componentNodes.filter((nodeEl) => nodeEl.data.serviceTag === group.tag);
        groupComponents.forEach((nodeEl, componentIndex) => {
          const nodeAngle =
            (-Math.PI / 2) + (2 * Math.PI * componentIndex) / Math.max(1, groupComponents.length);
          const nodeRadius = Math.min(240, 160 + Math.max(0, groupComponents.length - 6) * 10);
          positions.set(nodeEl.data.id, {
            x: sx + Math.cos(nodeAngle) * nodeRadius,
            y: sy + Math.sin(nodeAngle) * (nodeRadius * 0.72),
          });
        });
      });
    }

    return elementsWithPosition.map((el) => {
      const id = el?.data?.id;
      if (!id || !positions.has(id)) return el;
      return { ...el, position: positions.get(id) };
    });
  }, [
    filteredGroups,
    visibleEdges,
    activeGroupTag,
    renderedClusterLayout,
    visibleGroupTags,
    groupData,
    focusedTagSet,
    isFocusedView,
    isSingleFocusedView,
    customGroups,
    importedTags,
    useStarScene,
    pingStatusByNodeId,
  ]);

  useEffect(() => {
    if (useStarScene) {
      if (cyRef.current) {
        try {
          cyRef.current.destroy();
        } catch (error) {
          console.warn("Ignoring Cytoscape teardown error", error);
        }
        cyRef.current = null;
      }
      return undefined;
    }

    if (!containerRef.current || !cyMountRef.current) return undefined;
    if (cyRef.current) {
      try {
        cyRef.current.destroy();
      } catch (error) {
        console.warn("Ignoring Cytoscape teardown error", error);
      }
      cyRef.current = null;
    }

    const cy = cytoscape({
      container: cyMountRef.current,
      elements,
      style: [
        {
          selector: "node[kind = 'service']",
          style: {
            shape: "roundrectangle",
            "background-color": "#f3f5f8",
            "border-color": "data(groupColor)",
            "border-width": 1.8,
            label: "data(label)",
            color: "#2a2f38",
            "font-size": 11,
            "text-wrap": "wrap",
            "text-max-width": 140,
            width: "label",
            padding: 10,
            height: 40,
          },
        },
        {
          selector: "node[kind = 'service'][custom]",
          style: {
            "background-color": "#eef9f1",
            "border-color": "#2d9c45",
            "border-width": 1.8,
          },
        },
        {
          selector: "node[kind = 'component']",
          style: {
            shape: "ellipse",
            "background-color": "#ffffff",
            "border-color": "data(groupColor)",
            "border-width": 2.4,
            label: "data(label)",
            "background-image": "data(iconUri)",
            "background-fit": "contain",
            "background-width": "42px",
            "background-height": "42px",
            "background-image-opacity": 1,
            "background-position-x": "50%",
            "background-position-y": "50%",
            "background-offset-x": "0px",
            "background-offset-y": "0px",
            "background-repeat": "no-repeat",
            color: "data(groupColor)",
            "font-size": 11,
            "text-wrap": "wrap",
            "text-max-width": 170,
            "text-halign": "center",
            "text-valign": "center",
            "text-margin-y": 74,
            width: 108,
            height: 108,
          },
        },
        {
          selector: "node[kind = 'component'][pingStatus = 'running']",
          style: {
            "border-color": "#94a3b8",
            "border-width": 4,
          },
        },
        {
          selector: "node[kind = 'component'][pingStatus = 'success']",
          style: {
            "border-color": "#2d9c45",
            "border-width": 4.2,
          },
        },
        {
          selector: "node[kind = 'component'][pingStatus = 'failure'], node[kind = 'component'][pingStatus = 'error'], node[kind = 'component'][pingStatus = 'timeout']",
          style: {
            "border-color": "#d14343",
            "border-width": 4.2,
          },
        },
        {
          selector: "node:selected",
          style: {
            "border-color": "#2d9c45",
            "border-width": 2.5,
          },
        },
        {
          selector: "edge[kind = 'relation']",
          style: {
            width: 1.4,
            "line-color": "data(lineColor)",
            "target-arrow-shape": "triangle",
            "target-arrow-color": "data(lineColor)",
            "curve-style": "bezier",
          },
        },
        {
          selector: "edge[kind = 'relation'][custom]",
          style: {
            width: 2.2,
          },
        },
        {
          selector: "edge[kind = 'membership']",
          style: {
            width: 3.2,
            "line-color": "data(lineColor)",
            "target-arrow-shape": "none",
            "curve-style": "bezier",
            "line-style": "dashed",
            "line-dash-pattern": [14, 8],
            opacity: 0.95,
          },
        },
        {
          selector: "edge[kind = 'membership'][custom]",
          style: {
            width: 3.4,
            opacity: 1,
          },
        },
        {
          selector: "edge:selected",
          style: {
            "line-color": "#2d9c45",
            "target-arrow-color": "#2d9c45",
            width: 2.2,
          },
        },
      ],
      layout:
        layoutMode === "force-directed"
          ? {
              name: "cose",
              fit: true,
              padding: 36,
              animate: false,
              nodeRepulsion: 85000,
              idealEdgeLength: 160,
            }
          : layoutMode === "concentric"
            ? {
                name: "concentric",
                fit: true,
                padding: 40,
                animate: false,
                minNodeSpacing: 90,
                concentric: (node) => (node.data("kind") === "service" ? 3 : 1),
                levelWidth: () => 1,
              }
            : activeGroupTag
              ? {
                  name: "preset",
                  fit: true,
                  padding: 28,
                }
              : {
                  name: "breadthfirst",
                  directed: true,
                  spacingFactor: 1.25,
                  padding: 22,
                },
    });

    cy.on("tap", "node", (event) => {
      const data = event.target.data();
      if (data.kind === "component") {
        const nodeId = data.nodeId;
        if (!nodeId) return;
        setClickedComponent(null);
        setHoveredComponent({
          nodeId,
          serviceTag: data.serviceTag,
        });
        setSelectedNodeIds((prev) => {
          const next = new Set(prev);
          if (next.has(nodeId)) next.delete(nodeId);
          else next.add(nodeId);
          return next;
        });
        return;
      }

      const tag = event.target.id();
      setSelectedGroupTag(tag);
      setFocusedGroupTags((prev) => {
        const next = new Set(prev);
        next.add(tag);
        return next;
      });
      setHoveredComponent(null);
      setComponentActionTarget((prev) => prev || tag);
    });

    cy.on("cxttap", "node[kind = 'service']", (event) => {
      const tag = event.target.id();
      openGroupContextMenu(tag, event.originalEvent || event);
    });

    cy.on("cxttap", "node[kind = 'component']", (event) => {
      const data = event.target.data();
      const node = nodeById.get(data.nodeId);
      if (!node) return;
      openNodeContextMenu(node, data.serviceTag, event.originalEvent || event);
    });

    cy.on("tap", "edge", (event) => {
      setSelectedEdgeId(event.target.id());
    });

    cy.on("cxttap", "edge[kind = 'relation']", (event) => {
      openEdgeContextMenu(event.target.id(), event.originalEvent || event);
    });

    cy.on("tap", (event) => {
      if (event.target === cy) {
        setClickedComponent(null);
      }
    });

    cy.on("mouseover", "node[kind = 'component']", (event) => {
      const data = event.target.data();
      if (!data?.nodeId) return;
      setHoveredComponent({
        nodeId: data.nodeId,
        serviceTag: data.serviceTag,
      });
      setComponentActionTarget((prev) => prev || data.serviceTag || "");
    });

    cy.on("mouseout", "node[kind = 'component']", () => {
      setHoveredComponent((prev) => prev);
    });

    cy.on("dragfree", "node[kind = 'component']", (event) => {
      const componentData = event.target.data();
      const nodeId = componentData?.nodeId;
      const fromTag = componentData?.serviceTag;
      if (!nodeId) return;

      const renderedPos = event.target.renderedPosition();
      let targetTag = "";
      let bestDistance = Number.MAX_SAFE_INTEGER;
      cy.nodes("[kind = 'service']").forEach((serviceNode) => {
        const pos = serviceNode.renderedPosition();
        const dx = renderedPos.x - pos.x;
        const dy = renderedPos.y - pos.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance < bestDistance) {
          bestDistance = distance;
          targetTag = serviceNode.id();
        }
      });

      if (!targetTag || targetTag === fromTag || bestDistance > 180) return;
      connectNodesToGroup([nodeId], fromTag, targetTag);
    });

    cyRef.current = cy;
    if (activeGroupTag && layoutMode === "central") {
      const centerNode = cy.getElementById(activeGroupTag);
      if (centerNode && centerNode.length > 0) {
        cy.center(centerNode);
      }
    }
    return () => {
      try {
        cy.destroy();
      } catch (error) {
        console.warn("Ignoring Cytoscape cleanup error", error);
      }
      if (cyRef.current === cy) {
        cyRef.current = null;
      }
    };
  }, [elements, customGroups, importedTags, activeGroupTag, layoutMode, useStarScene]);

  function addCustomGroup() {
    const tag = normalizeTagName(newGroupName);
    if (!tag) return;
    pushUndoSnapshot();
    setCustomGroups((prev) => {
      const next = new Set(prev);
      next.add(tag);
      return next;
    });
    if (!selectedGroupTag) setSelectedGroupTag(tag);
    setFocusedGroupTags((prev) => {
      const next = new Set(prev);
      next.add(tag);
      return next;
    });
    setNewGroupName("");
    window.dispatchEvent(new CustomEvent("rnr:custom-tag-created", { detail: { project, tag, nodeIds: [] } }));
  }

  async function persistTagToNodes(tag, nodeIds) {
    const ids = [...new Set((nodeIds || []).filter(Boolean))];
    if (!tag || ids.length === 0) return { result: { ok: true, mode: "noop" }, mutations: [] };

    const selected = ids
      .map((id) => effectiveNodes.find((n) => n.id === id))
      .filter(Boolean);

    const mutations = selected.map((node) => {
      const currentTags = parseNodeTags(node);
      const nextTags = [...new Set([...currentTags, tag])].sort();
      return {
        nodeId: node.id,
        nodename: node.nodename,
        hostname: node.hostname,
        username: node.username || "",
        attributes: node.attributes || {},
        currentTags,
        addTags: [tag],
        nextTags,
      };
    });

    const result = await applyTagMutationsToInventory(project, mutations, { batchSize: WRITE_BATCH_SIZE });
    return { result, mutations };
  }

  function toggleNodeSelection(nodeId) {
    setSelectedNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  function nodeActionUrls(node) {
    const filter = buildNodeFilter([node.nodename || node.hostname]);
    return {
      run: filter ? buildAdhocUrl(project, filter) : "",
      create: filter ? buildCreateJobUrl(project, filter) : "",
    };
  }

  function groupActionUrls(tag) {
    const groupNodes = groupsByTag.get(tag) || [];
    const filter = buildNodeFilter(groupNodes.map((node) => node.nodename || node.hostname));
    return {
      run: filter ? buildAdhocUrl(project, filter) : "",
      create: filter ? buildCreateJobUrl(project, filter) : "",
    };
  }

  function openNodeContextMenu(node, serviceTag, event) {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      type: "node",
      x: event.clientX,
      y: event.clientY,
      nodeId: node.id,
      serviceTag,
    });
  }

  function openGroupContextMenu(tag, event) {
    event.preventDefault();
    event.stopPropagation();
    setSelectedGroupTag(tag);
    setContextMenu({
      type: "group",
      x: event.clientX,
      y: event.clientY,
      tag,
    });
  }

  function openEdgeContextMenu(edgeId, event) {
    event.preventDefault();
    event.stopPropagation();
    setSelectedEdgeId(edgeId);
    setContextMenu({
      type: "edge",
      x: event.clientX,
      y: event.clientY,
      edgeId,
    });
  }

  function closeContextMenu() {
    setContextMenu(null);
  }

  function showNodeDetails(node, serviceTag) {
    if (!node?.id) return;
    setHoveredComponent({ nodeId: node.id, serviceTag });
    setClickedComponent({ nodeId: node.id, serviceTag });
    setComponentActionTarget((prev) => prev || serviceTag || "");
  }

  function revealRelationInFocusedView(sourceTag, targetTag) {
    const source = normalizeTagName(sourceTag);
    const target = normalizeTagName(targetTag);
    if (!source && !target) return;

    setFocusedGroupTags((prev) => {
      const next = new Set(prev);
      if (source) next.add(source);
      if (target) next.add(target);
      return next;
    });

    if (target) {
      setSelectedGroupTag(target);
    } else if (source) {
      setSelectedGroupTag(source);
    }
  }

  async function assignSelectedToGroup() {
    const tag = normalizeTagName(newGroupName) || normalizeTagName(selectedGroupTag);
    if (!tag || selectedNodeIds.size === 0) return;
    assignNodesToTag(tag, [...selectedNodeIds]);
    setNewGroupName("");
  }

  async function assignNodesToTag(tag, nodeIds, options = {}) {
    const { recordHistory = true } = options;
    const normalized = normalizeTagName(tag);
    const ids = [...new Set((nodeIds || []).filter(Boolean))];
    if (!normalized || ids.length === 0) return;
    if (recordHistory) pushUndoSnapshot();

    setCustomGroups((prev) => {
      const next = new Set(prev);
      next.add(normalized);
      return next;
    });
    setCustomTagsByNodeId((prev) => {
      const next = new Map(prev);
      ids.forEach((nodeId) => {
        const s = new Set(next.get(nodeId) || []);
        s.add(normalized);
        next.set(nodeId, [...s]);
      });
      return next;
    });

    const { result, mutations } = await persistTagToNodes(normalized, ids);
    window.dispatchEvent(new CustomEvent("rnr:custom-tag-created", { detail: { project, tag: normalized, nodeIds: ids } }));
    if (!result.ok && mutations.length > 0) {
      setFallbackPatch(buildPatchBundle(project, mutations));
      setActionNotice(`Added tag "${normalized}" in UI. Inventory write fallback generated.`);
    } else if (result.ok) {
      setActionNotice(`Added ${ids.length} node(s) to "${formatTagLabel(normalized)}".`);
    }
  }

  function removeCustomTagFromNodes(tag, nodeIds, options = {}) {
    const { recordHistory = true } = options;
    if (recordHistory) pushUndoSnapshot();
    setCustomTagsByNodeId((prev) => {
      const next = new Map(prev);
      nodeIds.forEach((nodeId) => {
        const filtered = (next.get(nodeId) || []).filter((t) => t !== tag);
        if (filtered.length) next.set(nodeId, filtered);
        else next.delete(nodeId);
      });
      return next;
    });
  }

  function clearStarNodeOverride(serviceTag, nodeId) {
    if (!serviceTag || !nodeId) return;
    const overrideKey = `${serviceTag}::${nodeId}`;
    setStarNodeOverrides((prev) => {
      if (!prev.has(overrideKey)) return prev;
      const next = new Map(prev);
      next.delete(overrideKey);
      return next;
    });
  }

  async function moveNodesBetweenServices(nodeIds, fromTag, toTag, options = {}) {
    const { recordHistory = true } = options;
    const normalizedFrom = normalizeTagName(fromTag);
    const normalizedTo = normalizeTagName(toTag);
    const ids = [...new Set((nodeIds || []).filter(Boolean))];
    if (!normalizedTo || !ids.length || normalizedFrom === normalizedTo) return;
    if (recordHistory) pushUndoSnapshot();

    await assignNodesToTag(normalizedTo, ids, { recordHistory: false });
    if (normalizedFrom) {
      createRelationByDrop(normalizedFrom, normalizedTo, { recordHistory: false });
      revealRelationInFocusedView(normalizedFrom, normalizedTo);
    }
    const fromIsCustom = customGroups.has(normalizedFrom) && !importedTags.has(normalizedFrom);
    if (fromIsCustom) {
      removeCustomTagFromNodes(normalizedFrom, ids, { recordHistory: false });
      setActionNotice(`Moved ${ids.length} node(s) from "${formatTagLabel(normalizedFrom)}" to "${formatTagLabel(normalizedTo)}".`);
    } else if (normalizedFrom) {
      setActionNotice(
        `Added ${ids.length} node(s) to "${formatTagLabel(normalizedTo)}". Source "${formatTagLabel(normalizedFrom)}" is imported and cannot be removed automatically.`,
      );
    }
  }

  useEffect(() => {
    moveNodesBetweenServicesRef.current = moveNodesBetweenServices;
  }, [moveNodesBetweenServices]);

  async function connectNodesToGroup(nodeIds, fromTag, toTag, options = {}) {
    const { recordHistory = true } = options;
    const normalizedFrom = normalizeTagName(fromTag);
    const normalizedTo = normalizeTagName(toTag);
    const ids = [...new Set((nodeIds || []).filter(Boolean))];
    if (!normalizedTo || !ids.length || normalizedFrom === normalizedTo) return;
    if (recordHistory) pushUndoSnapshot();

    await assignNodesToTag(normalizedTo, ids, { recordHistory: false });
    if (normalizedFrom) {
      createRelationByDrop(normalizedFrom, normalizedTo, { recordHistory: false });
      revealRelationInFocusedView(normalizedFrom, normalizedTo);
    }
    setFocusedGroupTags((prev) => {
      const next = new Set(prev);
      if (normalizedFrom) next.add(normalizedFrom);
      next.add(normalizedTo);
      return next;
    });
    ids.forEach((nodeId) => clearStarNodeOverride(normalizedFrom, nodeId));
    setActionNotice(`Connected ${ids.length} node(s) from "${formatTagLabel(normalizedFrom)}" to "${formatTagLabel(normalizedTo)}".`);
  }

  useEffect(() => {
    connectNodesToGroupRef.current = connectNodesToGroup;
  }, [connectNodesToGroup]);

  async function addGroupNodesToActiveGroup(sourceTag) {
    const source = normalizeTagName(sourceTag);
    const target = normalizeTagName(activeGroupTag);
    if (!source || !target || source === target) return;
    const sourceNodes = groupsByTag.get(source) || [];
    const ids = sourceNodes.map((node) => node.id).filter(Boolean);
    if (!ids.length) {
      setActionNotice(`"${formatTagLabel(source)}" has no nodes to add.`);
      return;
    }
    await assignNodesToTag(target, ids);
    setActionNotice(`Added ${ids.length} node(s) from "${formatTagLabel(source)}" to "${formatTagLabel(target)}".`);
  }

  async function addGroupNodesToGroup(sourceTag, targetTag) {
    const source = normalizeTagName(sourceTag);
    const target = normalizeTagName(targetTag);
    if (!source || !target || source === target) return;
    const sourceNodes = groupsByTag.get(source) || [];
    const ids = sourceNodes.map((node) => node.id).filter(Boolean);
    if (!ids.length) {
      setActionNotice(`"${formatTagLabel(source)}" has no nodes to add.`);
      return;
    }
    await assignNodesToTag(target, ids);
    setActionNotice(`Added ${ids.length} node(s) from "${formatTagLabel(source)}" to "${formatTagLabel(target)}".`);
  }

  useEffect(() => {
    function onWindowClick() {
      setContextMenu(null);
      setGraphMenuOpen(false);
    }
    window.addEventListener("click", onWindowClick);
    window.addEventListener("blur", onWindowClick);
    return () => {
      window.removeEventListener("click", onWindowClick);
      window.removeEventListener("blur", onWindowClick);
    };
  }, []);

  async function handleDropIntoActiveGroup(event) {
    event.preventDefault();
    const droppedNodeId = event.dataTransfer.getData("application/x-rnr-node-id") || dragSourceNodeId;
    const droppedServiceTag = event.dataTransfer.getData("application/x-rnr-service-tag") || dragSourceService;
    setServiceDropTarget("");

    if (droppedNodeId && activeGroupTag) {
      if (droppedServiceTag && droppedServiceTag !== activeGroupTag) {
        await connectNodesToGroup([droppedNodeId], droppedServiceTag, activeGroupTag);
      } else {
        await assignNodesToTag(activeGroupTag, [droppedNodeId]);
      }
      setDragSourceNodeId("");
      setDragSourceService("");
      return;
    }

    if (droppedServiceTag && activeGroupTag) {
      await addGroupNodesToActiveGroup(droppedServiceTag);
      setDragSourceService("");
    }
  }

  function createRelationByDrop(source, target, options = {}) {
    const { recordHistory = true } = options;
    const src = normalizeTagName(source);
    const dst = normalizeTagName(target);
    if (!src || !dst || src === dst) return;
    if (recordHistory) pushUndoSnapshot();
    setRelationEdges((prev) =>
      uniqueById([
        ...prev,
        {
          id: relationId(src, dst),
          sourceTag: src,
          targetTag: dst,
          createdByUser: true,
          createdAt: new Date().toISOString(),
        },
      ]),
    );
    revealRelationInFocusedView(src, dst);
  }

  function deleteRelation() {
    if (!selectedEdgeId) return;
    const relation = relationEdges.find((e) => e.id === selectedEdgeId);
    if (!relation || !relation.createdByUser) return;
    const ok = window.confirm("Delete this relation? This action cannot be undone.");
    if (!ok) return;
    pushUndoSnapshot();
    setRelationEdges((prev) => prev.filter((e) => e.id !== selectedEdgeId));
    setSelectedEdgeId("");
  }

  function deleteCustomGroup(tag) {
    if (!customGroups.has(tag) || importedTags.has(tag)) return;
    const ok = window.confirm(
      `Delete custom group "${formatTagLabel(tag)}"?\n\nThis action cannot be undone and will remove related custom relations.`,
    );
    if (!ok) return;
    pushUndoSnapshot();

    setCustomGroups((prev) => {
      const next = new Set(prev);
      next.delete(tag);
      return next;
    });

    setCustomTagsByNodeId((prev) => {
      const next = new Map();
      prev.forEach((tags, nodeId) => {
        const filtered = (tags || []).filter((t) => t !== tag);
        if (filtered.length > 0) next.set(nodeId, filtered);
      });
      return next;
    });

    setRelationEdges((prev) => prev.filter((e) => e.sourceTag !== tag && e.targetTag !== tag));
    if (selectedGroupTag === tag) setSelectedGroupTag("");
    setFocusedGroupTags((prev) => {
      if (!prev.has(tag)) return prev;
      const next = new Set(prev);
      next.delete(tag);
      return next;
    });
  }

  function openPreview() {
    const mutations = computeMutations(relationEdges, groupsByTag);
    setPendingMutations(mutations);
    setWriteResult(null);
    setFallbackPatch(null);
    setPreviewOpen(true);
  }

  async function applyPreview() {
    if (!pendingMutations.length) return;
    setWriteProgress({
      completedBatches: 0,
      totalBatches: Math.max(1, Math.ceil(pendingMutations.length / WRITE_BATCH_SIZE)),
      completedMutations: 0,
      totalMutations: pendingMutations.length,
    });

    const result = await applyTagMutationsToInventory(project, pendingMutations, {
      batchSize: WRITE_BATCH_SIZE,
      onProgress: setWriteProgress,
    });
    setWriteResult(result);

    if (result.ok) {
      setCustomTagsByNodeId((prev) => {
        const next = new Map(prev);
        pendingMutations.forEach((mutation) => {
          const s = new Set(next.get(mutation.nodeId) || []);
          mutation.addTags.forEach((tag) => s.add(tag));
          next.set(mutation.nodeId, [...s]);
        });
        return next;
      });
      setFallbackPatch(null);
      return;
    }

    setFallbackPatch(buildPatchBundle(project, pendingMutations));
  }

  const selectedGroupNodes = useMemo(
    () => (activeGroupTag ? groupsByTag.get(activeGroupTag) || [] : []),
    [activeGroupTag, groupsByTag],
  );
  const selectedNodes = useMemo(
    () =>
      [...selectedNodeIds]
        .map((nodeId) => nodeById.get(nodeId))
        .filter(Boolean)
        .sort((a, b) => String(a.hostname || a.nodename).localeCompare(String(b.hostname || b.nodename))),
    [selectedNodeIds, nodeById],
  );
  const selectedFilter = useMemo(
    () => buildNodeFilter(selectedNodes.map((node) => node.nodename || node.hostname)),
    [selectedNodes],
  );
  const runUrl = selectedFilter ? buildAdhocUrl(project, selectedFilter) : "";
  const createJobUrl = selectedFilter ? buildCreateJobUrl(project, selectedFilter) : "";
  const hoveredComponentNode = hoveredComponent?.nodeId ? nodeById.get(hoveredComponent.nodeId) : null;
  const clickedComponentNode = clickedComponent?.nodeId ? nodeById.get(clickedComponent.nodeId) : null;
  const clickedComponentTags = clickedComponentNode ? parseNodeTags(clickedComponentNode) : [];
  const clickedComponentOtherTags = clickedComponentTags.filter(
    (tag) => !String(tag).startsWith("relation:") && tag !== activeGroupTag,
  );
  const contextMenuNode = contextMenu?.type === "node" && contextMenu?.nodeId ? nodeById.get(contextMenu.nodeId) : null;
  const contextMenuGroupTag = contextMenu?.type === "group" ? contextMenu.tag : "";
  const contextMenuEdge =
    contextMenu?.type === "edge" && contextMenu?.edgeId
      ? relationEdges.find((edge) => edge.id === contextMenu.edgeId) || null
      : null;
  const contextMenuNodeServiceTag = contextMenu?.type === "node" ? normalizeTagName(contextMenu.serviceTag) : "";
  const canRemoveContextNodeFromGroup =
    !!contextMenuNode &&
    !!contextMenuNodeServiceTag &&
    customGroups.has(contextMenuNodeServiceTag) &&
    !importedTags.has(contextMenuNodeServiceTag);
  const contextMenuUrls = contextMenuNode ? nodeActionUrls(contextMenuNode) : { run: "", create: "" };
  const contextGroupUrls = contextMenuGroupTag ? groupActionUrls(contextMenuGroupTag) : { run: "", create: "" };

  function centerGraphView() {
    if (useStarScene) {
      setStarView((prev) => ({ ...prev, x: 0, y: 0 }));
      return;
    }
    if (!cyRef.current) return;
    cyRef.current.fit(undefined, 36);
    cyRef.current.center();
  }

  function resetGraphView() {
    setGraphMenuOpen(false);
    if (useStarScene) {
      setStarView({ scale: 1, x: 0, y: 0 });
      setStarNodeOverrides(new Map());
      return;
    }
    if (!cyRef.current) return;
    cyRef.current.reset();
    cyRef.current.fit(undefined, 36);
    cyRef.current.center();
  }

  function selectAllNodesInActiveGroup() {
    if (!selectedGroupNodes.length) return;
    setSelectedNodeIds((prev) => {
      const next = new Set(prev);
      selectedGroupNodes.forEach((node) => next.add(node.id));
      return next;
    });
  }

  function deselectAllNodesInActiveGroup() {
    if (!selectedGroupNodes.length) return;
    setSelectedNodeIds((prev) => {
      const next = new Set(prev);
      selectedGroupNodes.forEach((node) => next.delete(node.id));
      return next;
    });
  }

  function downloadBlob(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  }

  function exportFocusedStarImage() {
    const safeText = (value) =>
      String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    const svgLines = [
      ...relationOverlay.map(
        (line) =>
          `<line x1="${line.x1}" y1="${line.y1}" x2="${line.x2}" y2="${line.y2}" stroke="#586a82" stroke-width="0.42" />`,
      ),
      ...spokeOverlay.map(
        (line) =>
          `<line x1="${line.x1}" y1="${line.y1}" x2="${line.x2}" y2="${line.y2}" stroke="#8ea1bb" stroke-width="0.34" stroke-dasharray="1.8 1.1" />`,
      ),
    ].join("");

    const centerBoxes = renderedClusterLayout
      .map((cluster) => {
        const width = cluster.centerBoxWidth / 10;
        const height = cluster.centerBoxHeight / 10;
        const x = cluster.center.left - width / 2;
        const y = cluster.center.top - height / 2;
        return [
          `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="1.2" ry="1.2" fill="#f3f5f8" stroke="#cfd5dd" stroke-width="0.16" />`,
          `<text x="${cluster.center.left}" y="${cluster.center.top - 0.8}" text-anchor="middle" font-size="1.8" fill="#2d9c45">${safeText(tagIcon(cluster.group.tag))}</text>`,
          `<text x="${cluster.center.left}" y="${cluster.center.top + 1.7}" text-anchor="middle" font-size="1.9" font-weight="700" fill="#2a2f38">${safeText(formatTagLabel(cluster.group.tag))}</text>`,
          `<text x="${cluster.center.left}" y="${cluster.center.top + 4.2}" text-anchor="middle" font-size="1.35" font-weight="600" fill="#667082">${cluster.group.count} nodes</text>`,
        ].join("");
      })
      .join("");

    const nodeMarkup = focusedStarNodes
      .map(({ node, left, top, nodeDiameter, iconSize, iconText }) => {
        const r = (nodeDiameter / 10) / 2;
        const label = safeText(shortNodeName(node));
        return [
          `<circle cx="${left}" cy="${top}" r="${r}" fill="#ffffff" stroke="#b8c1cf" stroke-width="0.22" />`,
          `<text x="${left}" y="${top + 0.5}" text-anchor="middle" dominant-baseline="middle" font-size="${(iconSize + 8) / 10}" fill="#2d9c45">${safeText(iconText)}</text>`,
          `<text x="${left}" y="${top + r + 3.1}" text-anchor="middle" font-size="1.35" font-weight="700" fill="#2d9c45">${label}</text>`,
        ].join("");
      })
      .join("");

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="#ffffff" />
  ${svgLines}
  ${centerBoxes}
  ${nodeMarkup}
</svg>`;

    downloadBlob(`node-management-${normalizeTagName(activeGroupTag || "diagram")}.svg`, svg, "image/svg+xml");
    setActionNotice("Exported current diagram as SVG.");
  }

  function exportGraphImage() {
    setGraphMenuOpen(false);
    if (useStarScene) {
      exportFocusedStarImage();
      return;
    }
    if (!cyRef.current) return;
    const dataUrl = cyRef.current.png({ full: true, scale: 2, bg: "#ffffff" });
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `node-management-${normalizeTagName(activeGroupTag || "graph")}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setActionNotice("Exported current graph as PNG.");
  }

  function extractExecutionState(payload) {
    return String(
      payload?.executionState ||
        payload?.status ||
        payload?.execution?.status ||
        payload?.execution?.executionState ||
        payload?.execState ||
        "",
    ).toUpperCase();
  }

  function executionCompleted(payload, stateValue) {
    if (typeof payload?.completed === "boolean") return payload.completed;
    return ["SUCCEEDED", "FAILED", "ABORTED", "TIMEDOUT"].includes(stateValue);
  }

  async function runPingForNode(node) {
    const address = nodeAddress(node);
    if (!address) {
      setActionNotice(`No usable host or IP found for ${node.hostname || node.nodename}.`);
      return;
    }
    const name = node.hostname || node.nodename;
    setPingStatusByNodeId((prev) => {
      const next = new Map(prev);
      next.set(node.id, {
        status: "running",
        label: "Pinging…",
        address,
      });
      return next;
    });
    setActionNotice(`Running ping against ${name}.`);

    try {
      const filter = buildNodeFilter([node.nodename || node.hostname]);
      const execution = await executeAdhocCommand(project, {
        exec: `ping -c 1 -W 2 ${address}`,
        filter,
        nodeKeepgoing: true,
        nodeThreadcount: 1,
      });

      let attempt = 0;
      while (attempt < 20) {
        attempt += 1;
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        const statePayload = await fetchExecutionState(execution.id);
        const stateValue = extractExecutionState(statePayload);
        if (!executionCompleted(statePayload, stateValue)) continue;

        const ok = stateValue === "SUCCEEDED";
        setPingStatusByNodeId((prev) => {
          const next = new Map(prev);
          next.set(node.id, {
            status: ok ? "success" : "failure",
            label: ok ? "Ping reachable" : "Ping failed",
            address,
            executionId: execution.id,
            executionState: stateValue,
          });
          return next;
        });
        setActionNotice(`${name}: ${ok ? "reachable" : "ping failed"}.`);
        return;
      }

      setPingStatusByNodeId((prev) => {
        const next = new Map(prev);
        next.set(node.id, {
          status: "timeout",
          label: "Ping timed out",
          address,
          executionId: execution.id,
        });
        return next;
      });
      setActionNotice(`${name}: ping execution timed out while waiting for result.`);
    } catch (error) {
      setPingStatusByNodeId((prev) => {
        const next = new Map(prev);
        next.set(node.id, {
          status: "error",
          label: error?.message || "Ping unavailable",
          address,
        });
        return next;
      });
      setActionNotice(`${name}: ${error?.message || "Ping unavailable"}.`);
    }
  }

  if (loading) return <div className="rvn-state">Loading node relations…</div>;
  if (error) return <div className="rvn-state rvn-error">{error}</div>;

  const selectedEdge = relationEdges.find((edge) => edge.id === selectedEdgeId) || null;
  const currentTagForAssign = normalizeTagName(newGroupName) || normalizeTagName(activeGroupTag);

  return (
    <div className="rvn-root rnr-root">
      <div className="rnr-controls">
        <div className="rnr-control-grid">
          <div className="rnr-block rnr-block-primary">
            <strong>Select Tag Group</strong>
            <div className="rnr-inline rnr-inline-compact">
              <select
                className="form-control input-sm rnr-search rnr-search-wide"
                value={activeGroupTag}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedGroupTag(next);
                  if (!next) {
                    setFocusedGroupTags(new Set());
                    return;
                  }
                  setFocusedGroupTags((prev) => new Set([...prev, next]));
                }}
              >
                <option value="">Select current tag group</option>
                {groupData.map((g) => (
                  <option key={`current-${g.tag}`} value={g.tag}>
                    {g.label} ({g.count})
                  </option>
                ))}
              </select>
            </div>
            {focusedTagList.length > 0 ? (
              <div className="rnr-focused-group-list">
                {focusedTagList.map((tag) => (
                  <button
                    key={`focus-chip-${tag}`}
                    type="button"
                    className={`rnr-service-chip ${tag === activeGroupTag ? "rnr-service-chip-active" : ""}`}
                    onClick={() => setSelectedGroupTag(tag)}
                  >
                    <span className="rnr-chip-icon">{tagIcon(tag)}</span>
                    {formatTagLabel(tag)}
                    <span className="rnr-focus-chip-count">({groupsByTag.get(tag)?.length || 0})</span>
                    {focusedTagList.length > 1 ? (
                      <span
                        className="rnr-focus-chip-remove"
                        onClick={(event) => {
                          event.stopPropagation();
                          setFocusedGroupTags((prev) => {
                            const next = new Set(prev);
                            next.delete(tag);
                            return next;
                          });
                          if (selectedGroupTag === tag) {
                            const fallback = focusedTagList.find((item) => item !== tag) || "";
                            setSelectedGroupTag(fallback);
                          }
                        }}
                      >
                        ×
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="rnr-block rnr-block-primary">
            <strong>Create Technical Service (Tag)</strong>
            <div className="rnr-inline rnr-inline-compact rnr-create-service-row">
              <input
                type="text"
                className="form-control input-sm rnr-search-wide"
                placeholder="new-service-tag"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
              />
              <button type="button" className="btn btn-default btn-sm" onClick={addCustomGroup}>
                Create Service
              </button>
              <button
                type="button"
                className="btn btn-default btn-sm"
                disabled={!currentTagForAssign || selectedNodeIds.size === 0}
                onClick={assignSelectedToGroup}
              >
                Add Selected Nodes
              </button>
            </div>
          </div>
        </div>

        <div className="rnr-block">
          <strong>Add Target Nodes To Current Group</strong>
          <div className="rnr-hint">
            Drag nodes onto a service chip to add that tag. Click a chip to relate the selected group to that target.
          </div>
          <div className="rnr-service-dnd-list">
            {filteredGroups.map((g) => (
              <button
                type="button"
                key={`dnd-${g.tag}`}
                className={`rnr-service-chip ${customGroups.has(g.tag) && !importedTags.has(g.tag) ? "rnr-service-chip-custom" : ""}`}
                draggable
                title={
                  activeGroupTag && g.tag !== activeGroupTag
                    ? `Drag ${g.label} into the active service to add all ${g.count} nodes`
                    : undefined
                }
                onClick={() => {
                  if (!activeGroupTag || activeGroupTag === g.tag) return;
                  createRelationByDrop(activeGroupTag, g.tag);
                }}
                onContextMenu={(e) => openGroupContextMenu(g.tag, e)}
                onDragStart={(e) => {
                  setDragSourceService(g.tag);
                  e.dataTransfer.setData("application/x-rnr-service-tag", g.tag);
                  e.dataTransfer.setData("text/plain", g.tag);
                }}
                onDragEnd={() => setDragSourceService("")}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const droppedNodeId = e.dataTransfer.getData("application/x-rnr-node-id") || dragSourceNodeId;
                  const droppedServiceTag =
                    e.dataTransfer.getData("application/x-rnr-service-tag") || dragSourceService;
                  if (droppedNodeId) {
                    if (droppedServiceTag && droppedServiceTag !== g.tag) {
                      connectNodesToGroup([droppedNodeId], droppedServiceTag, g.tag);
                    } else {
                      assignNodesToTag(g.tag, [droppedNodeId]);
                    }
                    setDragSourceNodeId("");
                    setDragSourceService("");
                    return;
                  }
                  if (!dragSourceService) return;
                  createRelationByDrop(dragSourceService, g.tag);
                  setDragSourceService("");
                }}
              >
                <span className="rnr-chip-icon">{tagIcon(g.tag)}</span> {g.label} ({g.count})
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rnr-layout">
        <div
          className={`rnr-graph-wrap ${serviceDropTarget === "graph" ? "rnr-dropzone-active" : ""}`}
          onDragOver={(e) => {
            if (!activeGroupTag) return;
            const hasService = dragSourceService || e.dataTransfer.types.includes("application/x-rnr-service-tag");
            const hasNode = dragSourceNodeId || e.dataTransfer.types.includes("application/x-rnr-node-id");
            if (!hasService && !hasNode) return;
            e.preventDefault();
            setServiceDropTarget("graph");
          }}
          onDragLeave={() => setServiceDropTarget((prev) => (prev === "graph" ? "" : prev))}
          onDrop={handleDropIntoActiveGroup}
        >
          <div className="rnr-graph-topbar">
            <div className="rnr-graph-actions">
              <button
                type="button"
                className="btn btn-default btn-xs"
                disabled={!undoStack.length}
                onClick={undoLastDiagramAction}
                title="Undo last diagram action"
              >
                ↶
              </button>
              <button
                type="button"
                className="btn btn-default btn-xs"
                disabled={!redoStack.length}
                onClick={redoLastDiagramAction}
                title="Redo last diagram action"
              >
                ↷
              </button>
            </div>
            <div className="rnr-topbar-menu">
              <button
                type="button"
                className="btn btn-default btn-xs"
                onClick={(event) => {
                  event.stopPropagation();
                  setGraphMenuOpen((prev) => !prev);
                }}
              >
                Menu
              </button>
              {graphMenuOpen ? (
                <div className="rnr-topbar-menu-panel" onClick={(event) => event.stopPropagation()}>
                  <button type="button" className="rnr-topbar-menu-item" onClick={centerGraphView}>
                    Center View
                  </button>
                  <button type="button" className="rnr-topbar-menu-item" onClick={resetGraphView}>
                    Reset View
                  </button>
                  <button type="button" className="rnr-topbar-menu-item" onClick={exportGraphImage}>
                    Export image
                  </button>
                  <div className="rnr-topbar-menu-divider" />
                  <button
                    type="button"
                    className={`rnr-topbar-menu-item ${layoutMode === "central" ? "rnr-topbar-menu-item-active" : ""}`}
                    onClick={() => {
                      const fallbackTag = activeGroupTag || focusedTagList[0] || groupData[0]?.tag || "";
                      const normalizedFocus = focusedTagList.length ? new Set(focusedTagList) : new Set(fallbackTag ? [fallbackTag] : []);
                      if (fallbackTag) setSelectedGroupTag(fallbackTag);
                      setFocusedGroupTags(normalizedFocus);
                      setStarNodeOverrides(new Map());
                      setStarView({ scale: 1, x: 0, y: 0 });
                      setLayoutMode("central");
                      setGraphMenuOpen(false);
                    }}
                  >
                    Centrally
                  </button>
                  <button
                    type="button"
                    className={`rnr-topbar-menu-item ${layoutMode === "force-directed" ? "rnr-topbar-menu-item-active" : ""}`}
                    onClick={() => {
                      setLayoutMode("force-directed");
                      setGraphMenuOpen(false);
                    }}
                  >
                    Force-directed
                  </button>
                  <button
                    type="button"
                    className={`rnr-topbar-menu-item ${layoutMode === "concentric" ? "rnr-topbar-menu-item-active" : ""}`}
                    onClick={() => {
                      setLayoutMode("concentric");
                      setGraphMenuOpen(false);
                    }}
                  >
                    Concentric
                  </button>
                </div>
              ) : null}
            </div>
          </div>
          <div
            className={`rnr-star-scene ${useStarScene ? "" : "rnr-hidden"}`}
            ref={starSceneRef}
            onWheel={(event) => {
              event.preventDefault();
              setStarView((prev) => {
                const nextScale = Math.max(0.55, Math.min(2.2, prev.scale + (event.deltaY > 0 ? -0.08 : 0.08)));
                return { ...prev, scale: nextScale };
              });
            }}
            onMouseDown={(event) => {
              if (event.button !== 0) return;
              if (event.target.closest(".rnr-star-node")) return;
              panRef.current = {
                startX: event.clientX,
                startY: event.clientY,
                originX: starView.x,
                originY: starView.y,
              };
            }}
          >
              <div
                className="rnr-star-viewport"
                style={{ transform: `translate(${starView.x}px, ${starView.y}px) scale(${starView.scale})` }}
              >
                <svg className="rnr-spoke-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  {relationOverlay.map((line) => (
                    <line
                      key={`relation-${line.id}`}
                      className={`rnr-relation-line ${line.custom ? "rnr-relation-line-custom" : ""}`}
                      style={{ stroke: line.color }}
                      x1={line.x1}
                      y1={line.y1}
                      x2={line.x2}
                      y2={line.y2}
                      onClick={() => setSelectedEdgeId(line.id)}
                      onContextMenu={(event) => openEdgeContextMenu(line.id, event)}
                    />
                  ))}
                  {spokeOverlay.map((line) => (
                    <line
                      key={`spoke-${line.id}`}
                      className={`rnr-spoke-line ${line.custom ? "rnr-spoke-line-custom" : ""}`}
                      style={{ stroke: line.color }}
                      x1={line.x1}
                      y1={line.y1}
                      x2={line.x2}
                      y2={line.y2}
                    />
                  ))}
                </svg>
                {renderedClusterLayout.map((cluster) => (
                  <div
                    key={`star-center-${cluster.group.tag}`}
                    className="rnr-star-center"
                    style={{ left: `${cluster.center.left}%`, top: `${cluster.center.top}%` }}
                    onContextMenu={(event) => openGroupContextMenu(cluster.group.tag, event)}
                    onDragOver={(event) => {
                      const hasService =
                        dragSourceService || event.dataTransfer.types.includes("application/x-rnr-service-tag");
                      const hasNode =
                        dragSourceNodeId || event.dataTransfer.types.includes("application/x-rnr-node-id");
                      if (!hasService && !hasNode) return;
                      event.preventDefault();
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const droppedNodeId =
                        event.dataTransfer.getData("application/x-rnr-node-id") || dragSourceNodeId;
                      const droppedServiceTag =
                        event.dataTransfer.getData("application/x-rnr-service-tag") || dragSourceService;
                      if (droppedNodeId) {
                        if (droppedServiceTag && droppedServiceTag !== cluster.group.tag) {
                          connectNodesToGroup([droppedNodeId], droppedServiceTag, cluster.group.tag);
                        } else {
                          assignNodesToTag(cluster.group.tag, [droppedNodeId]);
                        }
                        setDragSourceNodeId("");
                        setDragSourceService("");
                        return;
                      }
                      if (droppedServiceTag && droppedServiceTag !== cluster.group.tag) {
                        addGroupNodesToGroup(droppedServiceTag, cluster.group.tag);
                        createRelationByDrop(droppedServiceTag, cluster.group.tag);
                        setDragSourceService("");
                      }
                    }}
                  >
                    <div
                      className={`rnr-star-center-box ${cluster.compactMode ? "rnr-star-center-box-compact" : ""} ${
                        customGroups.has(cluster.group.tag) && !importedTags.has(cluster.group.tag)
                          ? "rnr-star-center-box-custom"
                          : ""
                      } ${starDragTargetTag === cluster.group.tag ? "rnr-star-center-box-drop-target" : ""}`}
                      style={{
                        width: `${cluster.centerBoxWidth}px`,
                        height: `${cluster.centerBoxHeight}px`,
                        borderColor: groupLineColor(cluster.group.tag),
                        boxShadow:
                          starDragTargetTag === cluster.group.tag
                            ? `0 0 0 4px color-mix(in srgb, ${groupLineColor(cluster.group.tag)} 24%, transparent), 0 10px 22px rgba(31, 42, 55, 0.12)`
                            : undefined,
                      }}
                    >
                      <div className="rnr-star-center-box-content">
                        <div className="rnr-star-center-icon">{tagIcon(cluster.group.tag)}</div>
                        <div className="rnr-star-center-title">{formatTagLabel(cluster.group.tag)}</div>
                        <div className="rnr-star-center-count">{cluster.group.count} nodes</div>
                      </div>
                    </div>
                  </div>
                ))}
                {focusedStarNodes.map(({ node, serviceTag, left, top, typeKey, nodeDiameter, iconSize, labelWidth }) => {
                  const active = clickedComponent?.nodeId === node.id && clickedComponent?.serviceTag === serviceTag;
                  const pingStatus = pingStatusByNodeId.get(node.id);
                  return (
                    <button
                      key={`star-node-${serviceTag}-${node.id}`}
                      type="button"
                      className={`rnr-star-node ${active ? "rnr-star-node-active" : ""}`}
                      style={{ left: `${left}%`, top: `${top}%` }}
                      onMouseDown={(event) => {
                        if (event.button !== 0) return;
                        dragRef.current = { nodeId: node.id, serviceTag };
                      }}
                      onContextMenu={(event) => openNodeContextMenu(node, serviceTag, event)}
                      onClick={() => {
                        setClickedComponent(null);
                        toggleNodeSelection(node.id);
                      }}
                      onMouseEnter={() => setHoveredComponent({ nodeId: node.id, serviceTag })}
                    >
                      <span
                        className="rnr-star-node-circle"
                        style={{ width: `${nodeDiameter}px`, height: `${nodeDiameter}px` }}
                      >
                        <span
                          className="rnr-star-node-icon-art"
                          style={{
                            width: `${iconSize + 14}px`,
                            height: `${iconSize + 14}px`,
                            backgroundImage: `url("${nodeTypeIconDataUri(typeKey, "#2d9c45")}")`,
                          }}
                        />
                        {pingStatus ? (
                          <span className={`rnr-node-ping-badge rnr-node-ping-${pingStatus.status}`} title={pingStatus.label}>
                            {pingStatus.status === "running" ? "…" : pingStatus.status === "success" ? "✓" : "!"}
                          </span>
                        ) : null}
                      </span>
                      <span className="rnr-star-node-label" style={{ maxWidth: `${labelWidth}px` }}>
                        {shortNodeName(node)}
                      </span>
                    </button>
                  );
                })}
              </div>
          </div>
          <div className={`rnr-graph ${useStarScene ? "rnr-hidden" : ""}`} ref={containerRef}>
            <div className="rnr-graph-canvas" ref={cyMountRef} />
          </div>
          {clickedComponentNode ? (
            <div className="rnr-graph-detail-overlay">
              <div className="rnr-overlay-head">
                <h6>Selected Node Details</h6>
                <button
                  type="button"
                  className="rnr-overlay-close"
                  aria-label="Close selected node details"
                  onClick={() => setClickedComponent(null)}
                >
                  ×
                </button>
              </div>
              <div className="rnr-detail-row">
                <span className="rnr-detail-key">Node</span>
                <span className="rnr-detail-value">
                  <span className="rnr-node-icon">{nodeTypeIcon(clickedComponentNode)}</span>{" "}
                  {clickedComponentNode.hostname || clickedComponentNode.nodename}
                </span>
              </div>
              <div className="rnr-detail-row">
                <span className="rnr-detail-key">OS</span>
                <span className="rnr-detail-value">{nodeOs(clickedComponentNode)}</span>
              </div>
              <div className="rnr-detail-row">
                <span className="rnr-detail-key">User @ Host</span>
                <span className="rnr-detail-value">
                  {clickedComponentNode.username || clickedComponentNode.attributes?.username || "unknown"}@
                  {clickedComponentNode.hostname || clickedComponentNode.nodename}
                </span>
              </div>
              <div className="rnr-detail-row">
                <span className="rnr-detail-key">Provider</span>
                <span className="rnr-detail-value">{nodeProvider(clickedComponentNode)}</span>
              </div>
              {pingStatusByNodeId.get(clickedComponentNode.id) ? (
                <div className="rnr-detail-row">
                  <span className="rnr-detail-key">Ping</span>
                  <span className="rnr-detail-value">
                    {pingStatusByNodeId.get(clickedComponentNode.id).label}
                  </span>
                </div>
              ) : null}
              <div className="rnr-detail-tags">
                <span className="rnr-detail-key">Tags</span>
                <div className="rnr-detail-tag-list">
                  {clickedComponentTags.map((tag) => (
                    <span key={`overlay-all-tag-${clickedComponentNode.id}-${tag}`} className="rnr-detail-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
              <div className="rnr-detail-tags">
                <span className="rnr-detail-key">Other Tags</span>
                <div className="rnr-detail-tag-list">
                  {clickedComponentOtherTags.length ? (
                    clickedComponentOtherTags.map((tag) => (
                      <span key={`overlay-other-tag-${clickedComponentNode.id}-${tag}`} className="rnr-detail-tag">
                        {tag}
                      </span>
                    ))
                  ) : (
                    <span className="rnr-hint">None</span>
                  )}
                </div>
              </div>
            </div>
          ) : null}
          {activeGroupTag ? (
            <div className="rnr-dropzone-hint">
              Drag a service chip or node here to add it to {formatTagLabel(activeGroupTag)}
            </div>
          ) : null}
          {contextMenu ? (
            <div
              className="rnr-context-menu"
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onClick={(e) => e.stopPropagation()}
            >
              {contextMenuNode ? (
                <>
                  <button
                    type="button"
                    className="rnr-context-item"
                    onClick={() => {
                      showNodeDetails(contextMenuNode, contextMenu.serviceTag || activeGroupTag || "");
                      closeContextMenu();
                    }}
                  >
                    Show node details
                  </button>
                  <button
                    type="button"
                    className="rnr-context-item"
                    onClick={() => {
                      closeContextMenu();
                      if (contextMenuUrls.run) window.location.assign(contextMenuUrls.run);
                    }}
                  >
                    Run command on this node
                  </button>
                  <button
                    type="button"
                    className="rnr-context-item"
                    onClick={() => {
                      closeContextMenu();
                      runPingForNode(contextMenuNode);
                    }}
                  >
                    Ping this node
                  </button>
                  <button
                    type="button"
                    className="rnr-context-item"
                    onClick={() => {
                      closeContextMenu();
                      if (contextMenuUrls.create) window.location.assign(contextMenuUrls.create);
                    }}
                  >
                    Create job for this node
                  </button>
                  <button
                    type="button"
                    className="rnr-context-item"
                    onClick={() => {
                      toggleNodeSelection(contextMenuNode.id);
                      closeContextMenu();
                    }}
                  >
                    {selectedNodeIds.has(contextMenuNode.id) ? "Remove from selection" : "Add to selection"}
                  </button>
                  {canRemoveContextNodeFromGroup ? (
                    <button
                      type="button"
                      className="rnr-context-item rnr-context-item-danger"
                      onClick={() => {
                        removeCustomTagFromNodes(contextMenuNodeServiceTag, [contextMenuNode.id]);
                        setActionNotice(
                          `Removed ${contextMenuNode.hostname || contextMenuNode.nodename} from "${formatTagLabel(contextMenuNodeServiceTag)}".`,
                        );
                        closeContextMenu();
                      }}
                    >
                      Remove from this group
                    </button>
                  ) : null}
                </>
              ) : null}
              {contextMenuEdge ? (
                <>
                  <button
                    type="button"
                    className="rnr-context-item"
                    onClick={() => {
                      setSelectedEdgeId(contextMenuEdge.id);
                      closeContextMenu();
                    }}
                  >
                    Select relation
                  </button>
                  <button
                    type="button"
                    className="rnr-context-item rnr-context-item-danger"
                    disabled={!contextMenuEdge.createdByUser}
                    onClick={() => {
                      setSelectedEdgeId(contextMenuEdge.id);
                      deleteRelation();
                      closeContextMenu();
                    }}
                  >
                    Delete relation
                  </button>
                </>
              ) : null}
              {contextMenuGroupTag ? (
                <>
                  <button
                    type="button"
                    className="rnr-context-item"
                    onClick={() => {
                      setSelectedGroupTag(contextMenuGroupTag);
                      setFocusedGroupTags(new Set([contextMenuGroupTag]));
                      closeContextMenu();
                    }}
                  >
                    Focus this group
                  </button>
                  <button
                    type="button"
                    className="rnr-context-item"
                    disabled={!contextGroupUrls.run}
                    onClick={() => {
                      closeContextMenu();
                      if (contextGroupUrls.run) window.location.assign(contextGroupUrls.run);
                    }}
                  >
                    Run command on this group
                  </button>
                  <button
                    type="button"
                    className="rnr-context-item"
                    disabled={!contextGroupUrls.create}
                    onClick={() => {
                      closeContextMenu();
                      if (contextGroupUrls.create) window.location.assign(contextGroupUrls.create);
                    }}
                  >
                    Create job for this group
                  </button>
                  {activeGroupTag && activeGroupTag !== contextMenuGroupTag ? (
                    <button
                      type="button"
                      className="rnr-context-item"
                      onClick={async () => {
                        await addGroupNodesToActiveGroup(contextMenuGroupTag);
                        closeContextMenu();
                      }}
                    >
                      Add this group's nodes to current group
                    </button>
                  ) : null}
                  {activeGroupTag && activeGroupTag !== contextMenuGroupTag ? (
                    <button
                      type="button"
                      className="rnr-context-item"
                      onClick={() => {
                        createRelationByDrop(activeGroupTag, contextMenuGroupTag);
                        setActionNotice(`Created relation ${formatTagLabel(activeGroupTag)} → ${formatTagLabel(contextMenuGroupTag)}.`);
                        closeContextMenu();
                      }}
                    >
                      Relate current group to this group
                    </button>
                  ) : null}
                  {customGroups.has(contextMenuGroupTag) && !importedTags.has(contextMenuGroupTag) ? (
                    <button
                      type="button"
                      className="rnr-context-item rnr-context-item-danger"
                      onClick={() => {
                        deleteCustomGroup(contextMenuGroupTag);
                        closeContextMenu();
                      }}
                    >
                      Delete custom group
                    </button>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        <div
          className={`rnr-side ${serviceDropTarget === "side" ? "rnr-dropzone-active" : ""}`}
          onDragOver={(e) => {
            if (!activeGroupTag) return;
            const hasService = dragSourceService || e.dataTransfer.types.includes("application/x-rnr-service-tag");
            const hasNode = dragSourceNodeId || e.dataTransfer.types.includes("application/x-rnr-node-id");
            if (!hasService && !hasNode) return;
            e.preventDefault();
            setServiceDropTarget("side");
          }}
          onDragLeave={() => setServiceDropTarget((prev) => (prev === "side" ? "" : prev))}
          onDrop={handleDropIntoActiveGroup}
        >
          <h5>Technical Service Details</h5>
          <div className="rnr-selected-machines">
            <div className="rnr-selected-title">
              <strong>Selected Machines ({selectedNodes.length})</strong>
            </div>
            {selectedNodes.length ? (
              <>
                <div className="rnr-selected-machine-list">
                  {selectedNodes.slice(0, 12).map((node) => (
                    <span key={`selected-${node.id}`} className="rnr-selected-machine-chip">
                      <span className="rnr-node-icon">{nodeTypeIcon(node)}</span>
                      {node.hostname || node.nodename}
                    </span>
                  ))}
                  {selectedNodes.length > 12 ? <span className="rnr-hint">+{selectedNodes.length - 12} more</span> : null}
                </div>
                <div className="rnr-inline">
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    disabled={!runUrl}
                    onClick={() => window.location.assign(runUrl)}
                  >
                    Run a command on {selectedNodes.length} Nodes
                  </button>
                  <button
                    type="button"
                    className="btn btn-default btn-sm"
                    disabled={!createJobUrl}
                    onClick={() => window.location.assign(createJobUrl)}
                  >
                    Create a job for {selectedNodes.length} Nodes
                  </button>
                </div>
              </>
            ) : (
              <div className="rnr-hint">Select one or more nodes to run actions.</div>
            )}
          </div>

          {hoveredComponentNode ? (
            <div className="rnr-component-actions">
              <h6>Component Quick Actions</h6>
              <div className="rnr-hint">
                {hoveredComponentNode.hostname || hoveredComponentNode.nodename} in {formatTagLabel(hoveredComponent.serviceTag)}
              </div>
              <div className="rnr-inline">
                <select
                  className="form-control input-sm"
                  value={componentActionTarget}
                  onChange={(e) => setComponentActionTarget(e.target.value)}
                >
                  <option value="">Target service</option>
                  {groupData.map((g) => (
                    <option key={`hover-target-${g.tag}`} value={g.tag}>
                      {g.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-default btn-sm"
                  disabled={!componentActionTarget}
                  onClick={() => assignNodesToTag(componentActionTarget, [hoveredComponentNode.id])}
                >
                  Add
                </button>
                <button
                  type="button"
                  className="btn btn-default btn-sm"
                  disabled={!componentActionTarget}
                  onClick={() =>
                    moveNodesBetweenServices([hoveredComponentNode.id], hoveredComponent.serviceTag, componentActionTarget)
                  }
                >
                  Move
                </button>
              </div>
            </div>
          ) : null}

          {activeGroupTag ? (
            <div>
              <div className="rnr-selected-title">
                <strong>{formatTagLabel(activeGroupTag)}</strong>
                {customGroups.has(activeGroupTag) && !importedTags.has(activeGroupTag) ? (
                  <button type="button" className="btn btn-xs btn-danger" onClick={() => deleteCustomGroup(activeGroupTag)}>
                    Delete Group
                  </button>
                ) : null}
              </div>
              <div className="rnr-hint">{selectedGroupNodes.length} nodes</div>
              <div className="rnr-hint rnr-panel-drop-hint">
                Drop a service chip or node here to add it to this group.
              </div>
              <div className="rnr-node-list">
                {selectedGroupNodes.slice(0, 250).map((node) => (
                  <label key={node.id} className="rnr-node-item">
                    <input
                      type="checkbox"
                      checked={selectedNodeIds.has(node.id)}
                      onChange={() => toggleNodeSelection(node.id)}
                    />
                    <span
                      draggable
                      onContextMenu={(e) => openNodeContextMenu(node, activeGroupTag, e)}
                      onDragStart={(e) => {
                        setDragSourceNodeId(node.id);
                        setDragSourceService(activeGroupTag);
                        e.dataTransfer.setData("application/x-rnr-node-id", node.id);
                        e.dataTransfer.setData("application/x-rnr-service-tag", activeGroupTag);
                        e.dataTransfer.setData("text/plain", node.id);
                      }}
                      onDragEnd={() => {
                        setDragSourceNodeId("");
                        setDragSourceService("");
                      }}
                      title="Drag this node to a Technical Service chip to add that tag"
                    >
                      <span className="rnr-node-icon">{nodeTypeIcon(node)}</span>{" "}
                      {node.hostname || node.nodename}
                    </span>
                  </label>
                ))}
                {selectedGroupNodes.length > 250 ? (
                  <div className="rnr-hint">Showing first 250 nodes for performance.</div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="rnr-hint">Select a service node in graph to inspect nodes and render components with relation lines.</div>
          )}

          {selectedEdge ? (
            <div className="rnr-edge-detail">
              <h6>Selected Relation</h6>
              <div>{formatTagLabel(selectedEdge.sourceTag)} → {formatTagLabel(selectedEdge.targetTag)}</div>
              <div className="rnr-hint">{relationTag(selectedEdge.sourceTag, selectedEdge.targetTag)}</div>
            </div>
          ) : null}
        </div>
      </div>

      {previewOpen ? (
        <div className="rvn-modal-backdrop" onClick={() => setPreviewOpen(false)}>
          <div className="rvn-modal rnr-modal" onClick={(e) => e.stopPropagation()}>
            <h4>Apply Relation Tags</h4>
            <div>
              Planned node updates: <strong>{pendingMutations.length}</strong> in{" "}
              <strong>{Math.max(1, Math.ceil(pendingMutations.length / WRITE_BATCH_SIZE))}</strong> batches
            </div>
            <div className="rnr-preview-list">
              {pendingMutations.slice(0, 50).map((mutation) => (
                <div key={mutation.nodeId} className="rnr-preview-item">
                  <strong>{mutation.hostname || mutation.nodename}</strong>
                  <span> + {mutation.addTags.join(", ")}</span>
                </div>
              ))}
              {pendingMutations.length > 50 ? (
                <div className="rnr-hint">Showing first 50 mutation rows.</div>
              ) : null}
            </div>

            {writeProgress ? (
              <div className="rnr-progress">
                Applying: {writeProgress.completedMutations}/{writeProgress.totalMutations} nodes (
                {writeProgress.completedBatches}/{writeProgress.totalBatches} batches)
              </div>
            ) : null}

            {writeResult ? (
              <div className={`rnr-result ${writeResult.ok ? "ok" : "warn"}`}>
                {writeResult.ok
                  ? "Tag updates applied via API."
                  : `Inventory write unavailable (${writeResult.error}). Use generated patch below.`}
              </div>
            ) : null}

            {fallbackPatch ? (
              <div className="rnr-patch-block">
                <h6>Fallback Patch (JSON)</h6>
                <textarea readOnly value={fallbackPatch.jsonText} rows={10} className="form-control" />
                <h6>Fallback Patch (XML)</h6>
                <textarea readOnly value={fallbackPatch.xmlText} rows={10} className="form-control" />
              </div>
            ) : null}

            <div className="rnr-modal-actions">
              <button type="button" className="btn btn-default btn-sm" onClick={() => setPreviewOpen(false)}>
                Close
              </button>
              <button
                type="button"
                className="btn btn-success btn-sm"
                disabled={pendingMutations.length === 0}
                onClick={applyPreview}
              >
                Confirm & Apply
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
