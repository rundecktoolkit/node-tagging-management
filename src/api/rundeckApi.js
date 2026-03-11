function rundeckBase() {
  const rdBase = window._rundeck?.rdBase || "/";
  return rdBase.endsWith("/") ? rdBase : `${rdBase}/`;
}

function apiVersions() {
  return [
    Number(window._rundeck?.apiVersion),
    Number(window._rundeck?.apiversion),
    57,
    56,
    55,
    54,
    53,
    52,
    51,
    50,
    44,
  ].filter((v, idx, arr) => Number.isInteger(v) && v > 0 && arr.indexOf(v) === idx);
}

const resourcesCache = new Map();
const inflightResourceRequests = new Map();
let preferredResourceEndpoint = null;

function detectDisplayedNodeCount() {
  const bodyText = document.body?.innerText || "";
  const match = bodyText.match(/Result:\s*(\d+)\s*Nodes?/i);
  return match ? Number(match[1]) : 0;
}

function uniqueBases() {
  const set = new Set();
  const add = (base) => {
    if (!base) return;
    const normalized = base.endsWith("/") ? base : `${base}/`;
    set.add(normalized);
  };

  const base = rundeckBase();
  add(base);
  add("/");

  if (window._rundeck?.appRoot) {
    add(window._rundeck.appRoot);
  }

  // Some pages expose rdBase as /project/<name>/; strip project segment for API paths.
  if (base.includes("/project/")) {
    add(base.split("/project/")[0] || "/");
  }

  const pathMatch = window.location.pathname.match(/^(.*)\/project\/[^/]+\/nodes(?:\/|$)/);
  if (pathMatch?.[1]) {
    add(pathMatch[1] || "/");
  }

  return [...set];
}

export function detectProjectName() {
  if (window._rundeck?.projectName) {
    return window._rundeck.projectName;
  }

  const url = new URL(window.location.href);
  const pathMatch = url.pathname.match(/\/project\/([^/]+)\/nodes(?:\/|$)/);
  if (pathMatch?.[1]) {
    return decodeURIComponent(pathMatch[1]);
  }

  return url.searchParams.get("project") || "";
}

function normalizeNode(rawNode, idx) {
  const attributes = { ...(rawNode.attributes || {}) };

  const nodename =
    rawNode.nodename || rawNode.name || rawNode.nodeName || `node-${idx}`;
  const hostname = rawNode.hostname || attributes.hostname || nodename;
  const username = rawNode.username || attributes.username || "";

  return {
    id: `${nodename}:${idx}`,
    nodename,
    hostname,
    username,
    tags: rawNode.tags || attributes.tags || [],
    attributes,
  };
}

function dedupeNodes(nodes) {
  const seen = new Set();
  return nodes.filter((node) => {
    const key = `${String(node.nodename || "").toLowerCase()}|${String(node.hostname || "").toLowerCase()}`;
    if (!node.nodename || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizePayload(payload) {
  if (Array.isArray(payload)) {
    return dedupeNodes(payload.map(normalizeNode));
  }

  if (payload?.resources && Array.isArray(payload.resources)) {
    return dedupeNodes(payload.resources.map(normalizeNode));
  }

  if (payload && typeof payload === "object") {
    return dedupeNodes(Object.values(payload).map(normalizeNode));
  }

  return [];
}

function extractNodesDeep(input, acc = []) {
  if (!input) return acc;

  if (Array.isArray(input)) {
    input.forEach((item) => extractNodesDeep(item, acc));
    return acc;
  }

  if (typeof input !== "object") {
    return acc;
  }

  const rawName = input.nodename || input.nodeName || input.name;
  const name = String(rawName || "").trim().toLowerCase();
  const hasNodeIdentity =
    Boolean(input.nodename || input.nodeName) ||
    (Boolean(input.name) &&
      (Boolean(input.hostname) ||
        Boolean(input.username) ||
        Boolean(input.tags) ||
        Boolean(input.attributes?.hostname) ||
        Boolean(input.attributes?.tags)));
  const banned = new Set([
    "provider",
    "tags",
    "tag",
    "host",
    "hostname",
    "username",
    "operating",
    "system",
    "unix",
  ]);

  if (hasNodeIdentity && !banned.has(name)) {
    acc.push(input);
  }

  Object.values(input).forEach((value) => {
    if (value && typeof value === "object") {
      extractNodesDeep(value, acc);
    }
  });

  return acc;
}

function normalizeLegacyPayload(payload) {
  if (!payload) return [];

  if (Array.isArray(payload)) {
    return dedupeNodes(payload.map(normalizeNode));
  }

  if (Array.isArray(payload.nodes)) {
    return dedupeNodes(payload.nodes.map(normalizeNode));
  }

  if (payload.nodes && typeof payload.nodes === "object") {
    return dedupeNodes(Object.values(payload.nodes).map(normalizeNode));
  }

  if (payload.resources) {
    if (Array.isArray(payload.resources)) {
      return dedupeNodes(payload.resources.map(normalizeNode));
    }
    if (typeof payload.resources === "object") {
      return dedupeNodes(Object.values(payload.resources).map(normalizeNode));
    }
  }

  if (payload.nodeSet?.nodes && typeof payload.nodeSet.nodes === "object") {
    return dedupeNodes(Object.values(payload.nodeSet.nodes).map(normalizeNode));
  }

  const deep = extractNodesDeep(payload);
  if (deep.length > 0) {
    return dedupeNodes(deep.map(normalizeNode));
  }

  return [];
}

async function tryLegacyNodeEndpoints(base, project) {
  const endpoints = [
    `${base}resources/nodesQueryAjax?project=${encodeURIComponent(project)}`,
    `${base}resources/nodesQueryAjax?project=${encodeURIComponent(project)}&nodeFilter=.*`,
    `${base}resources/nodeSummaryAjax?project=${encodeURIComponent(project)}`,
  ];

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        credentials: "same-origin",
      });
      if (!response.ok) continue;
      const payload = await response.json();
      const nodes = normalizeLegacyPayload(payload);
      if (nodes.length > 0) return nodes;
    } catch (_e) {
      // Ignore and continue probing.
    }
  }

  return [];
}

function scrapeNodesFromBrowseTable() {
  const knownTags = new Set();
  Array.from(document.querySelectorAll("a, span, button, li"))
    .map((el) => (el.textContent || "").trim())
    .forEach((text) => {
      const m = text.match(/^([A-Za-z0-9_.-]+)\s*\((\d+)\)$/);
      if (m?.[1]) {
        knownTags.add(m[1].toLowerCase());
      }
    });

  const knownTagEntries = [...knownTags]
    .map((tag) => ({ tag, compact: tag.replace(/[^a-z0-9]/g, "") }))
    .filter((item) => item.compact.length >= 2)
    .sort((a, b) => b.compact.length - a.compact.length);

  const rows = Array.from(document.querySelectorAll("table tbody tr")).filter((row) => {
    const cells = row.querySelectorAll("td");
    if (cells.length < 2) return false;
    const firstText = (cells[0]?.textContent || "").trim();
    if (!firstText) return false;
    if (/^(tags?|host|hostname|provider|attributes?)[:\s]*$/i.test(firstText)) return false;
    return true;
  });
  if (!rows.length) return [];

  const nodes = rows
    .map((row, idx) => {
      const cells = row.querySelectorAll("td");
      if (!cells.length) return null;

      const firstCellText = (cells[0]?.textContent || "").trim();
      const tagTokens = Array.from(cells[1]?.querySelectorAll("a, span, li, em, strong, code") || [])
        .map((el) => (el.textContent || "").trim().toLowerCase())
        .filter((t) => /^[a-z0-9_.-]{2,}$/.test(t))
        .filter((t) => !["tags", "tag"].includes(t));
      let resolvedTags = tagTokens;

      if (!resolvedTags.length) {
        const rawTagText = String(cells[1]?.textContent || "").toLowerCase();
        const compactRaw = rawTagText.replace(/[^a-z0-9]/g, "");
        if (compactRaw && knownTagEntries.length) {
          const matched = knownTagEntries
            .filter((item) => compactRaw.includes(item.compact))
            .map((item) => item.tag);
          resolvedTags = [...new Set(matched)];
        }
      }

      // Strict mode for fallback parsing: only keep tags that exist in
      // Rundeck's own known tag chip list. Unknown values are discarded.
      if (knownTags.size > 0) {
        resolvedTags = resolvedTags.filter((t) => knownTags.has(String(t).toLowerCase()));
      } else {
        resolvedTags = [];
      }

      const tagsText = resolvedTags.join(",");
      const userHostText = (cells[2]?.textContent || "").trim();
      const userHostMatch = userHostText.match(/([A-Za-z0-9._-]+)@([A-Za-z0-9._-]+)/);
      const username = userHostMatch?.[1] || "";
      const hostFromUserHost = userHostMatch?.[2] || "";
      const tokenMatch = firstCellText.match(/[A-Za-z0-9._-]+/g) || [];
      const nodename = tokenMatch[0] || "";
      if (!nodename) return null;
      const hostname = hostFromUserHost || (nodename.includes(".") ? nodename : `${nodename}.lab.local`);

      return normalizeNode(
        {
          nodename,
          hostname,
          username,
          tags: tagsText,
          attributes: {},
        },
        idx,
      );
    })
    .filter(Boolean);

  return dedupeNodes(nodes);
}

export async function fetchProjectResources(project, opts = {}) {
  if (!project) {
    throw new Error("Project name not found in page context.");
  }

  const cacheKey = String(project).toLowerCase();
  const force = Boolean(opts.force);
  const displayedCount = detectDisplayedNodeCount();

  if (!force && resourcesCache.has(cacheKey)) {
    const cached = resourcesCache.get(cacheKey);
    if (!displayedCount || cached.length >= displayedCount) {
      return cached;
    }
  }

  if (!force && inflightResourceRequests.has(cacheKey)) {
    return inflightResourceRequests.get(cacheKey);
  }

  const requestPromise = (async () => {
    const versions = apiVersions();
    const bases = uniqueBases();
    const endpoints = [];
    const seen = new Set();
    let bestNodes = [];

    const addEndpoint = (endpoint) => {
      if (!endpoint || seen.has(endpoint)) return;
      seen.add(endpoint);
      endpoints.push(endpoint);
    };

    if (preferredResourceEndpoint) {
      addEndpoint(preferredResourceEndpoint.replace("__PROJECT__", encodeURIComponent(project)));
    }

    for (const base of bases) {
      for (const version of versions) {
        addEndpoint(`${base}api/${version}/project/${encodeURIComponent(project)}/resources`);
      }
    }

    let lastError = null;
    let lastStatus = null;

    for (const endpoint of endpoints) {
      try {
        const response = await fetch(endpoint, {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
          credentials: "same-origin",
        });

        if (response.ok) {
          const payload = await response.json();
          const nodes = normalizePayload(payload);
          if (nodes.length === 0) continue;
          if (nodes.length > bestNodes.length) {
            bestNodes = nodes;
            preferredResourceEndpoint = endpoint.replace(encodeURIComponent(project), "__PROJECT__");
          }
          if (!displayedCount || nodes.length >= displayedCount) {
            resourcesCache.set(cacheKey, nodes);
            return nodes;
          }
          continue;
        }

        lastError = response;
        lastStatus = response.status;
      } catch (e) {
        lastError = e;
      }
    }

    for (const base of bases) {
      const legacyNodes = await tryLegacyNodeEndpoints(base, project);
      if (legacyNodes.length > bestNodes.length) {
        bestNodes = legacyNodes;
      }
      if (legacyNodes.length > 0 && (!displayedCount || legacyNodes.length >= displayedCount)) {
        resourcesCache.set(cacheKey, legacyNodes);
        return legacyNodes;
      }
    }

    const scraped = scrapeNodesFromBrowseTable();
    if (scraped.length > bestNodes.length) {
      bestNodes = scraped;
    }
    if (scraped.length > 0 && (!displayedCount || scraped.length >= displayedCount)) {
      resourcesCache.set(cacheKey, scraped);
      return scraped;
    }

    if (bestNodes.length > 0) {
      resourcesCache.set(cacheKey, bestNodes);
      return bestNodes;
    }

    if (lastStatus) {
      throw new Error(`API request failed (${lastStatus})`);
    }
    throw new Error(`API request failed (${lastError?.status || 404})`);
  })();

  inflightResourceRequests.set(cacheKey, requestPromise);

  try {
    return await requestPromise;
  } finally {
    inflightResourceRequests.delete(cacheKey);
  }
}

function mutationToNodePayload(mutation) {
  return {
    nodename: mutation.nodename,
    hostname: mutation.hostname,
    username: mutation.username || "",
    tags: mutation.nextTags || [],
    attributes: mutation.attributes || {},
  };
}

export async function applyTagMutationsToInventory(project, mutations, opts = {}) {
  const versions = apiVersions();
  const bases = uniqueBases();
  const batchSize = Math.max(1, Number(opts.batchSize || 200));
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : () => {};
  const batches = [];
  for (let i = 0; i < mutations.length; i += batchSize) {
    batches.push(mutations.slice(i, i + batchSize));
  }

  let attempted = false;
  for (let b = 0; b < batches.length; b += 1) {
    const batch = batches[b];
    let batchApplied = false;
    let lastError = null;

    for (const base of bases) {
      for (const version of versions) {
        const endpoint = `${base}api/${version}/project/${encodeURIComponent(project)}/resources`;
        attempted = true;
        try {
          const response = await fetch(endpoint, {
            method: "PUT",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            credentials: "same-origin",
            body: JSON.stringify({
              resources: batch.map(mutationToNodePayload),
            }),
          });

          if (response.ok) {
            batchApplied = true;
            break;
          }

          // Unsupported/forbidden endpoints should short-circuit into fallback mode.
          if ([401, 403, 404, 405, 415, 501].includes(response.status)) {
            lastError = new Error(`unsupported (${response.status})`);
            continue;
          }

          lastError = new Error(`request failed (${response.status})`);
        } catch (e) {
          lastError = e;
        }
      }
      if (batchApplied) break;
    }

    if (!batchApplied) {
      return {
        ok: false,
        mode: attempted ? "unsupported" : "not-attempted",
        appliedBatches: b,
        totalBatches: batches.length,
        error: lastError ? String(lastError.message || lastError) : "Unsupported write endpoint",
      };
    }

    onProgress({
      completedBatches: b + 1,
      totalBatches: batches.length,
      completedMutations: Math.min((b + 1) * batchSize, mutations.length),
      totalMutations: mutations.length,
    });
  }

  return {
    ok: true,
    mode: "api",
    appliedBatches: batches.length,
    totalBatches: batches.length,
  };
}

const DEMO_TAG_SETS = [
  ["cloud", "aws", "ec2"],
  ["vc2", "compute"],
  ["kubernetes", "k8s", "cluster"],
  ["networking", "router"],
  ["sysco", "switch"],
  ["virtual-machines", "vm"],
  ["vmware", "esxi"],
  ["firewall", "security"],
  ["linux", "backend"],
  ["database", "postgres"],
];

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function createSyntheticNodes(count = 30) {
  const nodes = [];
  for (let i = 1; i <= count; i += 1) {
    const tags = DEMO_TAG_SETS[i % DEMO_TAG_SETS.length];
    const name = `demo-node-${String(i).padStart(2, "0")}`;
    nodes.push(
      normalizeNode(
        {
          nodename: name,
          hostname: `${name}.lab.local`,
          username: i % 2 === 0 ? "ec2-user" : "root",
          tags,
          attributes: {
            os: i % 3 === 0 ? "ubuntu" : "alpine",
            environment: i % 2 === 0 ? "production" : "demo",
            provider: tags[0],
          },
        },
        10000 + i,
      ),
    );
  }
  return shuffle(nodes);
}

export function rundeckLinks() {
  return window.appLinks || {};
}

export function buildAdhocUrl(project, filter) {
  const links = rundeckLinks();
  const fallback = `${rundeckBase()}framework/adhoc`;
  const base = links.frameworkAdhoc || fallback;
  const url = new URL(base, window.location.origin);

  if (project) {
    url.searchParams.set("project", project);
  }
  if (filter) {
    url.searchParams.set("filter", filter);
  }

  return url.toString();
}

export function buildCreateJobUrl(project, filter) {
  const links = rundeckLinks();
  const fallback = `${rundeckBase()}scheduledExecution/create`;
  const base = links.scheduledExecutionCreate || fallback;
  const url = new URL(base, window.location.origin);

  if (project) {
    url.searchParams.set("project", project);
  }
  if (filter) {
    url.searchParams.set("filter", filter);
  }

  return url.toString();
}

export async function executeAdhocCommand(project, options = {}) {
  const versions = apiVersions();
  const body = new URLSearchParams();
  body.set("project", project);
  body.set("exec", options.exec || "");
  if (options.filter) body.set("filter", options.filter);
  if (typeof options.nodeKeepgoing === "boolean") {
    body.set("nodeKeepgoing", String(options.nodeKeepgoing));
  }
  if (options.nodeThreadcount) {
    body.set("nodeThreadcount", String(options.nodeThreadcount));
  }

  let lastError = null;
  for (const version of versions) {
    try {
      const response = await fetch(
        `${rundeckBase()}api/${version}/project/${encodeURIComponent(project)}/run/command`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          },
          credentials: "same-origin",
          body: body.toString(),
        },
      );

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message =
          payload?.error?.message ||
          payload?.message ||
          payload?.error ||
          `Command execution failed (${response.status})`;
        lastError = new Error(message);
        continue;
      }

      const executionId = payload?.id || payload?.execution?.id || payload?.executionId;
      if (!executionId) {
        lastError = new Error("Command execution did not return an execution id.");
        continue;
      }
      return {
        ok: true,
        id: executionId,
        payload,
      };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error("Command execution unavailable.");
}

export async function fetchExecutionState(executionId) {
  const links = rundeckLinks();
  const primary = links.executionAjaxExecState
    ? new URL(links.executionAjaxExecState, window.location.origin)
    : new URL(`${rundeckBase()}execution/ajaxExecState`, window.location.origin);
  primary.searchParams.set("id", executionId);
  primary.searchParams.set("_ts", Date.now());

  try {
    const response = await fetch(primary.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      credentials: "same-origin",
    });
    if (response.ok) {
      return await response.json();
    }
  } catch (_error) {
    // Fall through to API state endpoint.
  }

  for (const version of apiVersions()) {
    try {
      const response = await fetch(`${rundeckBase()}api/${version}/execution/${executionId}/state`, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        credentials: "same-origin",
      });
      if (!response.ok) continue;
      return await response.json();
    } catch (_error) {
      // Continue probing.
    }
  }

  throw new Error("Execution state unavailable.");
}
