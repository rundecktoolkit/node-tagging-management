import React from "react";
import NodeCluster from "./NodeCluster";

export default function NodeCard({
  group,
  color,
  selectedNodeIds,
  nodeTypeById,
  tagsById,
  onNodeClick,
  onNodeDetail,
  onHover,
  expanded,
  onToggleExpand,
  onCardHover,
  onCardLeave,
  onNodeDropToGroup,
  onDragOverTag,
  isDragOver,
  canDeleteTag,
  onDeleteTag,
}) {
  const headerStyle = {
    borderColor: color.border,
    background: color.bg,
    color: color.text,
  };

  return (
    <article
      className={`rvn-card ${isDragOver ? "is-drag-over" : ""}`}
      style={{ borderColor: color.border }}
      onMouseEnter={() => onCardHover(group.tag)}
      onMouseLeave={onCardLeave}
      onDragOver={(event) => {
        event.preventDefault();
        onDragOverTag(group.tag);
      }}
      onDragLeave={() => onDragOverTag("")}
      onDrop={(event) => {
        event.preventDefault();
        const draggedNodeId = event.dataTransfer.getData("text/rvn-node-id");
        onDragOverTag("");
        onNodeDropToGroup(group.tag, draggedNodeId);
      }}
    >
      <header
        className="rvn-card-header rvn-card-header-clickable"
        style={headerStyle}
        onClick={() => onToggleExpand(group.tag)}
      >
        <h4 className="rvn-card-title">{group.label}</h4>
        <div className="rvn-card-header-actions">
          <span className="rvn-card-count">{group.count} nodes</span>
          {canDeleteTag ? (
            <button
              type="button"
              className="rvn-tag-delete"
              title="Delete custom tag"
              onClick={(event) => {
                event.stopPropagation();
                onDeleteTag(group.tag);
              }}
            >
              ×
            </button>
          ) : null}
        </div>
      </header>

      <NodeCluster
        group={group}
        selectedNodeIds={selectedNodeIds}
        nodeTypeById={nodeTypeById}
        tagsById={tagsById}
        onNodeClick={onNodeClick}
        onNodeDetail={onNodeDetail}
        onHover={onHover}
        expanded={expanded}
        onToggleExpand={onToggleExpand}
        onDragOverTag={onDragOverTag}
      />
    </article>
  );
}
