const CUSTOM_TAGS_KEY_PREFIX = "rvn:custom-tags:";
const CUSTOM_TAG_MAP_KEY_PREFIX = "rvn:custom-tag-map:";
const CUSTOM_RELATIONS_KEY_PREFIX = "rvn:custom-relations:";

export function normalizeCustomTag(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_.-]/g, "");
}

function customTagsKey(project) {
  return `${CUSTOM_TAGS_KEY_PREFIX}${String(project || "").toLowerCase()}`;
}

function customTagMapKey(project) {
  return `${CUSTOM_TAG_MAP_KEY_PREFIX}${String(project || "").toLowerCase()}`;
}

function customRelationsKey(project) {
  return `${CUSTOM_RELATIONS_KEY_PREFIX}${String(project || "").toLowerCase()}`;
}

export function loadStoredCustomTags(project) {
  const key = customTagsKey(project);
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map(normalizeCustomTag).filter(Boolean))];
  } catch (_e) {
    return [];
  }
}

export function saveStoredCustomTags(project, tags) {
  const key = customTagsKey(project);
  const deduped = [...new Set((tags || []).map(normalizeCustomTag).filter(Boolean))];
  window.localStorage.setItem(key, JSON.stringify(deduped));
}

export function addStoredCustomTag(project, tag) {
  const normalized = normalizeCustomTag(tag);
  if (!normalized) return;
  const tags = loadStoredCustomTags(project);
  tags.push(normalized);
  saveStoredCustomTags(project, tags);
}

export function loadStoredCustomTagMap(project) {
  const key = customTagMapKey(project);
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();

    const entries = Object.entries(parsed).map(([nodeId, tags]) => [
      nodeId,
      [...new Set((Array.isArray(tags) ? tags : []).map(normalizeCustomTag).filter(Boolean))],
    ]);

    return new Map(entries.filter(([, tags]) => tags.length > 0));
  } catch (_e) {
    return new Map();
  }
}

export function saveStoredCustomTagMap(project, tagMap) {
  const key = customTagMapKey(project);
  const serializable = {};
  if (tagMap instanceof Map) {
    tagMap.forEach((tags, nodeId) => {
      const normalized = [...new Set((tags || []).map(normalizeCustomTag).filter(Boolean))];
      if (normalized.length > 0) serializable[nodeId] = normalized;
    });
  }
  window.localStorage.setItem(key, JSON.stringify(serializable));
}

export function loadStoredCustomTagState(project) {
  return {
    tags: loadStoredCustomTags(project),
    tagsByNodeId: loadStoredCustomTagMap(project),
  };
}

export function saveStoredCustomTagState(project, tags, tagsByNodeId) {
  saveStoredCustomTags(project, tags);
  saveStoredCustomTagMap(project, tagsByNodeId);
}

export function loadStoredCustomRelations(project) {
  const key = customRelationsKey(project);
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => ({
        ...item,
        sourceTag: normalizeCustomTag(item?.sourceTag),
        targetTag: normalizeCustomTag(item?.targetTag),
        createdByUser: true,
      }))
      .filter((item) => item.id && item.sourceTag && item.targetTag && item.sourceTag !== item.targetTag);
  } catch (_e) {
    return [];
  }
}

export function saveStoredCustomRelations(project, relations) {
  const key = customRelationsKey(project);
  const cleaned = (relations || [])
    .filter((item) => item?.createdByUser)
    .map((item) => ({
      id: item.id,
      sourceTag: normalizeCustomTag(item.sourceTag),
      targetTag: normalizeCustomTag(item.targetTag),
      createdByUser: true,
      createdAt: item.createdAt || new Date().toISOString(),
    }))
    .filter((item) => item.id && item.sourceTag && item.targetTag && item.sourceTag !== item.targetTag);
  window.localStorage.setItem(key, JSON.stringify(cleaned));
}
