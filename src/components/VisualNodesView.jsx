import React, { useEffect, useMemo, useRef, useState } from "react";
import NodeCard from "./NodeCard";
import {
  fetchProjectResources,
  buildAdhocUrl,
  buildCreateJobUrl,
  applyTagMutationsToInventory,
} from "../api/rundeckApi";
import { buildNodeFilter, groupNodesByTag, inferNodeType, parseNodeTags } from "../utils/tagParser";
import { colorForTag } from "../utils/colorHash";
import { loadStoredCustomTagState, normalizeCustomTag, saveStoredCustomTagState } from "../utils/customTagStore";

const GROUPS_PER_PAGE = 12;

function nodeMapFromGroups(groups) {
  const byId = new Map();
  groups.forEach((group) => {
    group.nodes.forEach((node) => byId.set(node.id, node));
  });
  return byId;
}

export default function VisualNodesView({ project }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [nodes, setNodes] = useState([]);
  const [selectedNodeIds, setSelectedNodeIds] = useState(new Set());
  const [expandedGroups, setExpandedGroups] = useState(new Set());
  const [hoveredNode, setHoveredNode] = useState(null);
  const [hoveredGroupTag, setHoveredGroupTag] = useState(null);
  const [detailNode, setDetailNode] = useState(null);
  const [customGroups, setCustomGroups] = useState(new Set());
  const [tagOverridesByNodeId, setTagOverridesByNodeId] = useState(new Map());
  const [dragOverTag, setDragOverTag] = useState("");
  const [newTagInput, setNewTagInput] = useState("");
  const [lastSelectedIndex, setLastSelectedIndex] = useState(null);
  const [page, setPage] = useState(1);
  const [persistNotice, setPersistNotice] = useState("");
  const [priorityTags, setPriorityTags] = useState([]);
  const hoverLeaveTimerRef = useRef(null);
  const retryTimerRef = useRef(null);

  async function loadNodes(force = true) {
    try {
      setLoading(true);
      const responseNodes = await fetchProjectResources(project, { force });
      setNodes(responseNodes);
      setError("");
    } catch (e) {
      setError(e.message || "Unable to load nodes.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!mounted) return;
      await loadNodes(true);
    })();
    return () => {
      mounted = false;
    };
  }, [project]);

  useEffect(() => {
    const stored = loadStoredCustomTagState(project);
    setCustomGroups(new Set(stored.tags || []));
    setTagOverridesByNodeId(stored.tagsByNodeId || new Map());
  }, [project]);

  useEffect(() => {
    saveStoredCustomTagState(project, [...customGroups], tagOverridesByNodeId);
  }, [project, customGroups, tagOverridesByNodeId]);

  useEffect(() => {
    async function onActivated() {
      await loadNodes(true);
    }
    window.addEventListener("rvn:tab-activated", onActivated);
    return () => {
      window.removeEventListener("rvn:tab-activated", onActivated);
    };
  }, [project]);

  useEffect(() => {
    if (loading || error || nodes.length > 0) return;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(() => {
      loadNodes(true);
    }, 800);
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, [loading, error, nodes.length, project]);

  const effectiveNodes = useMemo(() => {
    return nodes.map((node) => {
      const baseTags = parseNodeTags(node);
      const extra = tagOverridesByNodeId.get(node.id) || [];
      const merged = [...new Set([...baseTags, ...extra])];
      return { ...node, tags: merged };
    });
  }, [nodes, tagOverridesByNodeId]);

  const groups = useMemo(() => {
    const baseGroups = groupNodesByTag(effectiveNodes);
    const map = new Map(baseGroups.map((group) => [group.tag, group]));
    customGroups.forEach((tag) => {
      if (!map.has(tag)) {
        map.set(tag, {
          tag,
          label: tag === "untagged" ? "Untagged" : tag.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
          nodes: [],
          count: 0,
        });
      }
    });
    const mergedGroups = [...map.values()];
    const priorityIndex = new Map(priorityTags.map((tag, idx) => [tag, idx]));

    return mergedGroups.sort((a, b) => {
      const aPriority = priorityIndex.has(a.tag) ? priorityIndex.get(a.tag) : Number.MAX_SAFE_INTEGER;
      const bPriority = priorityIndex.has(b.tag) ? priorityIndex.get(b.tag) : Number.MAX_SAFE_INTEGER;
      if (aPriority !== bPriority) return aPriority - bPriority;
      return b.count - a.count || a.label.localeCompare(b.label);
    });
  }, [effectiveNodes, priorityTags, customGroups]);

  const pagedGroups = useMemo(() => {
    const start = (page - 1) * GROUPS_PER_PAGE;
    return groups.slice(start, start + GROUPS_PER_PAGE);
  }, [groups, page]);

  const pageCount = Math.max(1, Math.ceil(groups.length / GROUPS_PER_PAGE));

  useEffect(() => {
    if (page > pageCount) {
      setPage(pageCount);
    }
  }, [page, pageCount]);

  const allOrderedNodes = useMemo(
    () =>
      [...effectiveNodes].sort((a, b) =>
        String(a.hostname || a.nodename).localeCompare(String(b.hostname || b.nodename)),
      ),
    [effectiveNodes],
  );

  const nodeIndexById = useMemo(() => {
    const indexById = new Map();
    allOrderedNodes.forEach((node, idx) => indexById.set(node.id, idx));
    return indexById;
  }, [allOrderedNodes]);

  const nodeTypeById = useMemo(() => {
    const map = new Map();
    effectiveNodes.forEach((node) => {
      const tags = parseNodeTags(node);
      map.set(node.id, inferNodeType(tags));
    });
    return map;
  }, [effectiveNodes]);

  const tagsById = useMemo(() => {
    const map = new Map();
    effectiveNodes.forEach((node) => {
      map.set(node.id, parseNodeTags(node));
    });
    return map;
  }, [effectiveNodes]);

  const importedTagSet = useMemo(() => {
    const set = new Set();
    nodes.forEach((node) => {
      parseNodeTags(node).forEach((tag) => set.add(tag));
    });
    return set;
  }, [nodes]);

  const customTagSet = useMemo(() => {
    const set = new Set(customGroups);
    tagOverridesByNodeId.forEach((tags) => {
      (tags || []).forEach((tag) => set.add(tag));
    });
    return set;
  }, [tagOverridesByNodeId, customGroups]);

  const groupCountByTag = useMemo(() => {
    const map = new Map();
    groups.forEach((group) => map.set(group.tag, group.count));
    return map;
  }, [groups]);

  const nodesById = useMemo(() => nodeMapFromGroups(groups), [groups]);

  function prioritizeTag(tag) {
    const normalized = String(tag || "").trim().toLowerCase();
    if (!normalized) return;
    setPriorityTags((prev) => [normalized, ...prev.filter((item) => item !== normalized)]);
    setPage(1);
  }

  function toggleGroup(tag) {
    const next = new Set(expandedGroups);
    if (next.has(tag)) next.delete(tag);
    else next.add(tag);
    setExpandedGroups(next);
  }

  function handleCardHover(tag) {
    if (hoverLeaveTimerRef.current) {
      clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
    setHoveredGroupTag(tag);
  }

  function handleCardLeave() {
    if (hoverLeaveTimerRef.current) {
      clearTimeout(hoverLeaveTimerRef.current);
    }
    hoverLeaveTimerRef.current = setTimeout(() => {
      setHoveredGroupTag(null);
      hoverLeaveTimerRef.current = null;
    }, 180);
  }

  function selectRange(fromIndex, toIndex) {
    const [start, end] = fromIndex < toIndex ? [fromIndex, toIndex] : [toIndex, fromIndex];
    const next = new Set(selectedNodeIds);

    for (let i = start; i <= end; i += 1) {
      if (allOrderedNodes[i]) {
        next.add(allOrderedNodes[i].id);
      }
    }

    setSelectedNodeIds(next);
  }

  function handleNodeClick(node, event) {
    const currentIndex = nodeIndexById.get(node.id);

    if (event.shiftKey && lastSelectedIndex !== null && currentIndex !== undefined) {
      selectRange(lastSelectedIndex, currentIndex);
      setLastSelectedIndex(currentIndex);
      return;
    }

    const next = new Set(selectedNodeIds);
    if (next.has(node.id)) next.delete(node.id);
    else next.add(node.id);
    setSelectedNodeIds(next);
    if (currentIndex !== undefined) setLastSelectedIndex(currentIndex);
  }

  function handleNodeDetail(node) {
    setDetailNode(node);
  }

  function handleNodeDropToGroup(targetTag, draggedNodeId) {
    if (!targetTag || !draggedNodeId) return;
    prioritizeTag(targetTag);
    setCustomGroups((prev) => {
      const next = new Set(prev);
      next.add(normalizeCustomTag(targetTag));
      return next;
    });
    setTagOverridesByNodeId((prev) => {
      const next = new Map(prev);
      const existing = new Set(next.get(draggedNodeId) || []);
      existing.add(String(targetTag).toLowerCase());
      next.set(draggedNodeId, [...existing]);
      return next;
    });
    persistTagToNodes(String(targetTag).toLowerCase(), [draggedNodeId]);
  }

  function clearSelection() {
    setSelectedNodeIds(new Set());
  }

  async function persistTagToNodes(tag, nodeIds) {
    const ids = [...new Set((nodeIds || []).filter(Boolean))];
    if (!tag || ids.length === 0) return;

    const selectedNodes = ids
      .map((id) => allOrderedNodes.find((node) => node.id === id))
      .filter(Boolean);

    const mutations = selectedNodes.map((node) => {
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

    try {
      const result = await applyTagMutationsToInventory(project, mutations, { batchSize: 150 });
      if (result.ok) {
        setPersistNotice(`Saved tag "${tag}" to inventory for ${mutations.length} node(s).`);
      } else {
        setPersistNotice(
          `Custom tag "${tag}" was added in the UI for this session. This Rundeck instance does not expose a writable inventory tag endpoint (${result.error}).`,
        );
      }
    } catch (e) {
      setPersistNotice(
        `Custom tag "${tag}" was added in the UI for this session. Inventory persistence failed: ${e.message || e}`,
      );
    }

    window.dispatchEvent(
      new CustomEvent("rvn:tag-created", {
        detail: {
          tag,
          nodeIds: ids,
        },
      }),
    );
  }

  function applyNewTagToSelected() {
    const tag = String(newTagInput || "").trim().toLowerCase();
    if (!tag || selectedNodeIds.size === 0) return;
    prioritizeTag(tag);
    setCustomGroups((prev) => {
      const next = new Set(prev);
      next.add(tag);
      return next;
    });

    setTagOverridesByNodeId((prev) => {
      const next = new Map(prev);
      [...selectedNodeIds].forEach((nodeId) => {
        const existing = new Set(next.get(nodeId) || []);
        existing.add(tag);
        next.set(nodeId, [...existing]);
      });
      return next;
    });
    setNewTagInput("");
    persistTagToNodes(tag, [...selectedNodeIds]);
  }

  function deleteCustomTag(tag) {
    if (!tag || importedTagSet.has(tag)) return;
    const ok = window.confirm(
      `Delete custom tag "${tag}"?\n\nThis will remove the tag from all nodes in Visual Nodes for this session.\nThis action cannot be undone.`,
    );
    if (!ok) return;
    setCustomGroups((prev) => {
      const next = new Set(prev);
      next.delete(tag);
      return next;
    });
    setTagOverridesByNodeId((prev) => {
      const next = new Map();
      prev.forEach((tags, nodeId) => {
        const filtered = (tags || []).filter((t) => t !== tag);
        if (filtered.length > 0) {
          next.set(nodeId, filtered);
        }
      });
      return next;
    });
    setPriorityTags((prev) => prev.filter((item) => item !== tag));
    setExpandedGroups((prev) => {
      if (!prev.has(tag)) return prev;
      const next = new Set(prev);
      next.delete(tag);
      return next;
    });
  }

  useEffect(() => {
    function onCustomTagCreated(event) {
      const tag = String(event?.detail?.tag || "").trim().toLowerCase();
      const nodeIds = event?.detail?.nodeIds || [];
      if (!tag) return;
      setCustomGroups((prev) => {
        const next = new Set(prev);
        next.add(tag);
        return next;
      });
      if (nodeIds.length) {
        setTagOverridesByNodeId((prev) => {
          const next = new Map(prev);
          nodeIds.forEach((nodeId) => {
            const existing = new Set(next.get(nodeId) || []);
            existing.add(tag);
            next.set(nodeId, [...existing]);
          });
          return next;
        });
      }
      prioritizeTag(tag);
    }

    window.addEventListener("rvn:tag-created", onCustomTagCreated);
    window.addEventListener("rnr:custom-tag-created", onCustomTagCreated);
    return () => {
      window.removeEventListener("rvn:tag-created", onCustomTagCreated);
      window.removeEventListener("rnr:custom-tag-created", onCustomTagCreated);
    };
  }, []);

  function applyActionMenuSelection(selectedNames) {
    const selectedFilter = buildNodeFilter(selectedNames);
    const hasSelection = selectedNames.length > 0;
    const count = hasSelection ? selectedNames.length : nodes.length;
    const nodeLabel = count === 1 ? "Node" : "Nodes";
    const runUrl = hasSelection ? buildAdhocUrl(project, selectedFilter) : null;
    const createUrl = hasSelection ? buildCreateJobUrl(project, selectedFilter) : null;

    const links = Array.from(document.querySelectorAll(".dropdown-menu a"));
    links.forEach((link) => {
      const text = (link.textContent || "").trim();
      if (/^Run a command on /i.test(text)) {
        link.textContent = `Run a command on ${count} ${nodeLabel}`;
        if (!link.dataset.rvnOriginalHref && link.getAttribute("href")) {
          link.dataset.rvnOriginalHref = link.getAttribute("href");
        }
        if (runUrl) link.setAttribute("href", runUrl);
        else if (link.dataset.rvnOriginalHref) link.setAttribute("href", link.dataset.rvnOriginalHref);
      }
      if (/^Create a job for /i.test(text)) {
        link.textContent = `Create a job for ${count} ${nodeLabel}`;
        if (!link.dataset.rvnOriginalHref && link.getAttribute("href")) {
          link.dataset.rvnOriginalHref = link.getAttribute("href");
        }
        if (createUrl) link.setAttribute("href", createUrl);
        else if (link.dataset.rvnOriginalHref) link.setAttribute("href", link.dataset.rvnOriginalHref);
      }
    });
  }

  useEffect(() => {
    const selectedNames = [...selectedNodeIds]
      .map((id) => nodesById.get(id))
      .filter(Boolean)
      .map((node) => node.nodename);
    applyActionMenuSelection(selectedNames);
  }, [selectedNodeIds, nodesById, nodes.length, project]);

  useEffect(() => {
    function onDropdownToggle(event) {
      const toggle = event.target && event.target.closest
        ? event.target.closest(".dropdown-toggle,[data-toggle='dropdown']")
        : null;
      if (!toggle) return;
      window.setTimeout(() => {
        const selectedNames = [...selectedNodeIds]
          .map((id) => nodesById.get(id))
          .filter(Boolean)
          .map((node) => node.nodename);
        applyActionMenuSelection(selectedNames);
      }, 0);
    }

    document.addEventListener("click", onDropdownToggle, true);
    return () => {
      document.removeEventListener("click", onDropdownToggle, true);
    };
  }, [selectedNodeIds, nodesById, nodes.length, project]);

  useEffect(() => () => {
    if (hoverLeaveTimerRef.current) {
      clearTimeout(hoverLeaveTimerRef.current);
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
    }
  }, []);

  function runOnSelectedNodes() {
    const selectedNames = [...selectedNodeIds]
      .map((id) => nodesById.get(id))
      .filter(Boolean)
      .map((node) => node.nodename);

    const filter = buildNodeFilter(selectedNames);
    if (!filter) return;

    window.location.assign(buildAdhocUrl(project, filter));
  }

  if (loading) {
    return <div className="rvn-state">Loading visual nodes…</div>;
  }

  if (error) {
    return <div className="rvn-state rvn-error">{error}</div>;
  }

  return (
    <div className="rvn-root">
      <div className="rvn-toolbar">
        <div className="rvn-toolbar-left">
          <span className="rvn-pill">{nodes.length} nodes</span>
          <span className="rvn-pill">{groups.length} groups</span>
          <span className="rvn-pill">Drag a node into a group to add tag</span>
          <div className="rvn-tag-creator">
            <input
              type="text"
              className="form-control input-sm"
              placeholder="New tag"
              value={newTagInput}
              onChange={(event) => setNewTagInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") applyNewTagToSelected();
              }}
            />
            <button
              type="button"
              className="btn btn-default btn-sm"
              disabled={!newTagInput.trim() || selectedNodeIds.size === 0}
              onClick={applyNewTagToSelected}
            >
              Apply Tag To Selected
            </button>
          </div>
          <button
            type="button"
            className="btn btn-default btn-sm"
            disabled={selectedNodeIds.size === 0}
            onClick={clearSelection}
          >
            Clear Selection
          </button>
        </div>

        <button
          type="button"
          className="btn btn-success btn-sm"
          disabled={selectedNodeIds.size === 0}
          onClick={runOnSelectedNodes}
        >
          Run Job on Selected Nodes ({selectedNodeIds.size})
        </button>
      </div>

      {persistNotice ? <div className="rvn-state">{persistNotice}</div> : null}

      {hoveredNode ? (
        <div className="rvn-hoverbox">
          <strong>{hoveredNode.hostname || hoveredNode.nodename}</strong>
          <div>Node: {hoveredNode.nodename}</div>
          <div>User: {hoveredNode.username || "n/a"}</div>
          <div>Tags: {(tagsById.get(hoveredNode.id) || []).join(", ") || "none"}</div>
          <div>
            Attributes:{" "}
            {Object.entries(hoveredNode.attributes || {})
              .slice(0, 6)
              .map(([k, v]) => `${k}=${v}`)
              .join(", ") || "none"}
          </div>
        </div>
      ) : null}

      <div className="rvn-grid">
        {pagedGroups.map((group) => (
          <NodeCard
            key={group.tag}
            group={group}
            color={colorForTag(group.tag)}
            selectedNodeIds={selectedNodeIds}
            nodeTypeById={nodeTypeById}
            tagsById={tagsById}
            onNodeClick={handleNodeClick}
            onNodeDetail={handleNodeDetail}
            onHover={setHoveredNode}
            expanded={expandedGroups.has(group.tag) || hoveredGroupTag === group.tag}
            onToggleExpand={toggleGroup}
            onCardHover={handleCardHover}
            onCardLeave={handleCardLeave}
            onNodeDropToGroup={handleNodeDropToGroup}
            onDragOverTag={setDragOverTag}
            isDragOver={dragOverTag === group.tag}
            canDeleteTag={customTagSet.has(group.tag) && !importedTagSet.has(group.tag)}
            onDeleteTag={deleteCustomTag}
          />
        ))}
      </div>

      <div className="rvn-pagination">
        <button
          type="button"
          className="btn btn-default btn-xs"
          disabled={page <= 1}
          onClick={() => setPage((prev) => Math.max(1, prev - 1))}
        >
          Previous
        </button>
        <span>
          Page {page} / {pageCount}
        </span>
        <button
          type="button"
          className="btn btn-default btn-xs"
          disabled={page >= pageCount}
          onClick={() => setPage((prev) => Math.min(pageCount, prev + 1))}
        >
          Next
        </button>
      </div>

      {detailNode ? (
        <div className="rvn-modal-backdrop" onClick={() => setDetailNode(null)}>
          <div className="rvn-modal" onClick={(e) => e.stopPropagation()}>
            <h4>{detailNode.hostname || detailNode.nodename}</h4>
            <div><strong>Nodename:</strong> {detailNode.nodename}</div>
            <div><strong>Username:</strong> {detailNode.username || "n/a"}</div>
            <div><strong>Tags:</strong> {(tagsById.get(detailNode.id) || []).join(", ") || "none"}</div>
            <div className="rvn-related">
              <strong>Related groups:</strong>
              <div className="rvn-related-list">
                {(tagsById.get(detailNode.id) || []).map((tag) => (
                  <span key={`${detailNode.id}-${tag}`} className="rvn-related-chip">
                    {tag} ({groupCountByTag.get(tag) || 0})
                  </span>
                ))}
              </div>
            </div>
            <pre>{JSON.stringify(detailNode.attributes || {}, null, 2)}</pre>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setDetailNode(null)}>
              Close
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
