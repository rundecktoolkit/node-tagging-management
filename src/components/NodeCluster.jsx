import React from "react";

const ICON_BY_TYPE = {
  router: "glyphicon glyphicon-transfer",
  switch: "glyphicon glyphicon-random",
  firewall: "glyphicon glyphicon-fire",
  cloud: "glyphicon glyphicon-cloud",
  server: "glyphicon glyphicon-hdd",
};

function metadataTitle(node, tags) {
  const attrs = node.attributes || {};
  const attrPairs = Object.keys(attrs)
    .slice(0, 8)
    .map((key) => `${key}: ${attrs[key]}`)
    .join(" | ");

  return [
    `Hostname: ${node.hostname || "n/a"}`,
    `Node: ${node.nodename || "n/a"}`,
    `User: ${node.username || "n/a"}`,
    `Tags: ${tags.join(", ") || "none"}`,
    attrPairs ? `Attributes: ${attrPairs}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function displayNodeLabel(node) {
  const host = String(node.hostname || "").trim();
  const name = String(node.nodename || "").trim();
  if (host && !/^(provider|tags?|host)$/i.test(host)) return host;
  if (name && !/^(provider|tags?|host)$/i.test(name)) return name;
  return host || name || "unknown-node";
}

export default function NodeCluster({
  group,
  selectedNodeIds,
  nodeTypeById,
  tagsById,
  onNodeClick,
  onNodeDetail,
  onHover,
  expanded,
  onToggleExpand,
  onDragOverTag,
}) {
  const maxVisible = expanded ? group.nodes.length : Math.min(3, group.nodes.length);
  const visibleNodes = group.nodes.slice(0, maxVisible);
  const hiddenCount = group.nodes.length - visibleNodes.length;

  return (
    <div className="rvn-group-list">
      {visibleNodes.map((node) => {
        const selected = selectedNodeIds.has(node.id);
        const nodeType = nodeTypeById.get(node.id) || "server";
        const iconCss = ICON_BY_TYPE[nodeType] || ICON_BY_TYPE.server;
        const tags = tagsById.get(node.id) || [];

        return (
          <button
            type="button"
            key={`${group.tag}-${node.id}`}
            className={`rvn-node-row ${selected ? "is-selected" : ""}`}
            aria-label={metadataTitle(node, tags)}
            draggable
            onMouseEnter={() => onHover(node)}
            onMouseLeave={() => onHover(null)}
            onClick={(event) => onNodeClick(node, event)}
            onDoubleClick={() => onNodeDetail(node)}
            onDragStart={(event) => {
              event.dataTransfer.setData("text/rvn-node-id", node.id);
              event.dataTransfer.effectAllowed = "copyMove";
            }}
            onDragEnd={() => onDragOverTag("")}
          >
            <span className="rvn-node-icon">
              <i className={iconCss} aria-hidden="true" />
            </span>
            <span className="rvn-node-host">{displayNodeLabel(node)}</span>
          </button>
        );
      })}

      {group.nodes.length > 3 ? (
        <button
          type="button"
          className="rvn-more"
          onClick={() => onToggleExpand(group.tag)}
        >
          {expanded ? "Show less" : `Show all (${hiddenCount} more)`}
        </button>
      ) : null}
    </div>
  );
}
