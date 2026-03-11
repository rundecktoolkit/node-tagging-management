function normalizeTagValue(raw) {
  if (!raw) return [];

  if (Array.isArray(raw)) {
    return raw
      .map((t) => String(t).trim())
      .filter(Boolean)
      .map((t) => t.toLowerCase());
  }

  return String(raw)
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => t.toLowerCase());
}

export function formatTagLabel(tag) {
  const value = String(tag || "").trim();
  if (!value) return "Untagged";

  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([a-zA-Z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-zA-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function parseNodeTags(node) {
  return normalizeTagValue(node.tags || node.attributes?.tags);
}

export function inferNodeType(tags) {
  const tagSet = new Set((tags || []).map((t) => t.toLowerCase()));
  const has = (needle) =>
    [...tagSet].some((tag) => tag.includes(needle.toLowerCase()));

  if (has("db") || has("database") || has("postgres") || has("mysql") || has("mssql") || has("oracle")) {
    return "database";
  }
  if (has("firewall") || has("security") || has("fortinet") || has("checkpoint") || has("paloalto")) {
    return "firewall";
  }
  if (has("router") || has("juniper") || has("wan")) return "router";
  if (
    has("switch") ||
    has("network") ||
    has("cisco") ||
    has("arista") ||
    has("aggregation") ||
    has("access") ||
    has("core")
  ) {
    return "switch";
  }
  if (has("ec2") || has("aws")) return "cloud";
  return "server";
}

export function groupNodesByTag(nodes) {
  const groups = new Map();

  nodes.forEach((node) => {
    const tags = parseNodeTags(node);
    const groupTags = tags.length ? tags : ["untagged"];

    groupTags.forEach((tag) => {
      if (!groups.has(tag)) {
        groups.set(tag, []);
      }
      groups.get(tag).push(node);
    });
  });

  return [...groups.entries()]
    .map(([tag, groupedNodes]) => ({
      tag,
      label: tag === "untagged" ? "Untagged" : formatTagLabel(tag),
      nodes: [...groupedNodes].sort((a, b) =>
        String(a.hostname || a.nodename).localeCompare(
          String(b.hostname || b.nodename),
        ),
      ),
      count: groupedNodes.length,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function buildNodeFilter(nodeNames) {
  const cleaned = nodeNames
    .map((name) => String(name || "").trim())
    .filter(Boolean)
    .map((name) => name.replace(/,/g, "\\,"));

  return cleaned.length ? `name:${cleaned.join(",")}` : "";
}
