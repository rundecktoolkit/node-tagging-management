const PALETTE = [
  { name: "slate-1", border: "#d7dbe3", bg: "#f7f8fa", text: "#2a2f38" },
  { name: "slate-2", border: "#cfd5de", bg: "#f3f5f8", text: "#2a2f38" },
  { name: "slate-3", border: "#d6dde5", bg: "#f8f9fb", text: "#2a2f38" },
  { name: "slate-4", border: "#ccd3dc", bg: "#f2f4f7", text: "#2a2f38" },
];

function hashString(input) {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export function colorForTag(tagName) {
  const key = (tagName || "untagged").toLowerCase();
  const index = hashString(key) % PALETTE.length;
  return PALETTE[index];
}

export function availablePalette() {
  return PALETTE.map((item) => item.name);
}
