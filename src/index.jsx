import React from "react";
import { createRoot } from "react-dom/client";
import VisualNodesView from "./components/VisualNodesView";
import NodesRelationsView from "./components/NodesRelationsView";
import { detectProjectName } from "./api/rundeckApi";
import { addStoredCustomTag, loadStoredCustomTags, normalizeCustomTag } from "./utils/customTagStore";
import "./styles.css";

const TABS = [
  {
    tabId: "tab_link_visual_nodes",
    paneId: "visual_nodes_tab",
    title: "Node Groups",
    eventName: "rvn:tab-activated",
    render: (project) => <VisualNodesView project={project} />,
    insertAfterId: "tab_link_summary",
  },
  {
    tabId: "tab_link_nodes_relations",
    paneId: "nodes_relations_tab",
    title: "Node Management",
    eventName: "rnr:tab-activated",
    render: (project) => <NodesRelationsView project={project} />,
    insertAfterId: "tab_link_visual_nodes",
  },
];

const STANDALONE_TAB_HOST_ID = "rvn-standalone-tab-host";
const STANDALONE_PANES_ID = "rvn-standalone-panes";

class TabErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error("Visual Nodes tab render failed", error);
  }

  render() {
    if (this.state.error) {
      return React.createElement(
        "div",
        { className: "rvn-state rvn-error" },
        `Plugin tab failed to render: ${this.state.error?.message || "Unknown error"}`
      );
    }
    return this.props.children;
  }
}

function isNodesPage() {
  const meta = document.querySelector('meta[name="tabpage"]');
  if (meta && meta.getAttribute("content") === "nodes") {
    return true;
  }

  return /\/framework\/nodes(?:\?|$)/.test(window.location.href);
}


function formatTagLabel(tag) {
  return String(tag || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([a-zA-Z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-zA-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function findBrowseTagContainer() {
  const panes = Array.from(document.querySelectorAll(".tab-pane"));
  const roots = panes.length ? panes : [document.body];
  const candidates = roots.flatMap((root) => Array.from(root.querySelectorAll("div, ul")));
  let best = null;
  let bestScore = 0;

  candidates.forEach((el) => {
    const children = Array.from(el.children || []);
    if (children.length < 4) return;
    const tagLike = children.filter((child) => /\(\d+\)/.test((child.textContent || "").trim()));
    if (tagLike.length < 4) return;
    const score = tagLike.length;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  });

  return best;
}

function injectBrowseCustomTags(project) {
  const tags = loadStoredCustomTags(project);
  if (!tags.length) return;

  const container = findBrowseTagContainer();
  if (!container) return;

  tags.forEach((tag) => {
    if (container.querySelector(`[data-rvn-custom-tag="${tag}"]`)) return;
    const chip = document.createElement("span");
    chip.className = "rvn-browse-custom-chip";
    chip.setAttribute("data-rvn-custom-tag", tag);
    chip.textContent = `${formatTagLabel(tag)} (custom)`;
    container.appendChild(chip);
  });
}

function ensureVisualNodesTab() {
  if (!isNodesPage()) {
    return;
  }

  const tabList = findNodesTabList();
  const tabContent = findTabContent(tabList);

  if (tabList && tabContent) {
    TABS.forEach((tabSpec) => ensureTab(tabList, tabContent, tabSpec));
    return;
  }

  ensureStandaloneTabs();
}

function ensureTab(tabList, tabContent, tabSpec) {
  let tab = document.getElementById(tabSpec.tabId);
  if (!tab) {
    tab = document.createElement("li");
    tab.id = tabSpec.tabId;
    tab.className = "rvn-plugin-tab";
    const anchor = document.createElement("a");
    anchor.href = `#${tabSpec.paneId}`;
    anchor.setAttribute("data-toggle", "tab");
    anchor.className = "rvn-plugin-tab-link";
    anchor.setAttribute("data-rvn-label", tabSpec.title);
    anchor.setAttribute("title", tabSpec.title);
    const label = document.createElement("span");
    label.className = "rvn-plugin-tab-label";
    label.textContent = tabSpec.title;
    anchor.appendChild(label);
    anchor.addEventListener("click", (event) => {
      event.preventDefault();
      activateTab(tabList, tabContent, tab, tabSpec.paneId);
      window.dispatchEvent(new CustomEvent(tabSpec.eventName));
    });
    tab.appendChild(anchor);

    const targetTabNode = document.getElementById(tabSpec.insertAfterId);
    if (targetTabNode && targetTabNode.parentElement === tabList) {
      targetTabNode.insertAdjacentElement("afterend", tab);
    } else {
      tabList.appendChild(tab);
    }
  }

  let pane = document.getElementById(tabSpec.paneId);
  if (!pane) {
    pane = document.createElement("div");
    pane.id = tabSpec.paneId;
    pane.className = "tab-pane";
    tabContent.appendChild(pane);
  }

  mountPaneIfNeeded(pane, React.createElement(TabErrorBoundary, null, tabSpec.render(detectProjectName())));
}

function ensureStandaloneTabs() {
  const browseTab = findBrowseTabElement();
  if (!browseTab) return;

  const tabRow = findStandaloneTabRow(browseTab);
  const panelRoot = findStandalonePanelRoot(tabRow);
  if (!tabRow || !panelRoot) return;

  if (!browseTab.dataset.rvnBrowseBound) {
    browseTab.dataset.rvnBrowseBound = "true";
    browseTab.addEventListener("click", () => activateStandaloneTab(null, tabRow, panelRoot));
  }

  let host = document.getElementById(STANDALONE_TAB_HOST_ID);
  if (!host) {
    host = document.createElement("span");
    host.id = STANDALONE_TAB_HOST_ID;
    host.className = "rvn-standalone-tab-host";
    browseTab.insertAdjacentElement("afterend", host);
  }

  const paneHost = ensureStandalonePaneHost(panelRoot, tabRow);
  TABS.forEach((tabSpec) => ensureStandaloneTab(host, paneHost, tabRow, panelRoot, browseTab, tabSpec));
}

function ensureStandalonePaneHost(panelRoot, tabRow) {
  let paneHost = document.getElementById(STANDALONE_PANES_ID);
  if (paneHost) return paneHost;

  paneHost = document.createElement("div");
  paneHost.id = STANDALONE_PANES_ID;
  paneHost.className = "rvn-standalone-panes";
  paneHost.style.display = "none";
  tabRow.insertAdjacentElement("afterend", paneHost);
  return paneHost;
}

function ensureStandaloneTab(host, paneHost, tabRow, panelRoot, browseTab, tabSpec) {
  let template = document.getElementById(tabSpec.tabId);
  if (!template) {
    template = browseTab.cloneNode(true);
    template.id = tabSpec.tabId;
    template.classList.add("rvn-standalone-tab", "rvn-plugin-tab");
    template.removeAttribute("href");
    template.removeAttribute("data-toggle");
    template.removeAttribute("aria-controls");
    template.removeAttribute("aria-selected");
    template.removeAttribute("aria-expanded");
    template.setAttribute("data-rvn-tab", tabSpec.paneId);
    setStandaloneTabLabel(template, tabSpec.title);
    template.addEventListener("click", (event) => {
      event.preventDefault();
      activateStandaloneTab(tabSpec, tabRow, panelRoot);
      window.dispatchEvent(new CustomEvent(tabSpec.eventName));
    });
    host.appendChild(template);
  }

  let pane = document.getElementById(tabSpec.paneId);
  if (!pane) {
    pane = document.createElement("div");
    pane.id = tabSpec.paneId;
    pane.className = "rvn-standalone-pane";
    pane.style.display = "none";
    paneHost.appendChild(pane);
  }

  mountPaneIfNeeded(pane, React.createElement(TabErrorBoundary, null, tabSpec.render(detectProjectName())));
}

function mountPaneIfNeeded(pane, element) {
  if (!pane) return;
  if (pane.dataset.rvnMounted === "true" && pane.children.length > 0) return;
  const root = createRoot(pane);
  root.render(element);
  pane.dataset.rvnMounted = "true";
}

function setStandaloneTabLabel(element, label) {
  const children = Array.from(element.children || []);
  if (!children.length) {
    element.textContent = label;
    return;
  }

  const textLike =
    children.find((child) => !child.children.length) ||
    children.find((child) => /browse/i.test(child.textContent || "")) ||
    children[children.length - 1];

  if (textLike) {
    textLike.textContent = label;
  } else {
    element.textContent = label;
  }
}

function activateStandaloneTab(tabSpec, tabRow, panelRoot) {
  const paneHost = document.getElementById(STANDALONE_PANES_ID);
  if (!paneHost) return;

  const nativeBlocks = Array.from(panelRoot.children).filter(
    (child) => child !== tabRow && child !== paneHost
  );

  const standaloneTabs = Array.from(document.querySelectorAll(".rvn-standalone-tab"));

  if (!tabSpec) {
    paneHost.style.display = "none";
    nativeBlocks.forEach((child) => {
      child.style.display = "";
    });
    standaloneTabs.forEach((tab) => tab.classList.remove("active"));
    return;
  }

  paneHost.style.display = "";
  nativeBlocks.forEach((child) => {
    child.style.display = "none";
  });

  Array.from(paneHost.children).forEach((pane) => {
    pane.style.display = pane.id === tabSpec.paneId ? "" : "none";
  });

  standaloneTabs.forEach((tab) => {
    tab.classList.toggle("active", tab.id === tabSpec.tabId);
  });
}

function findNodesTabList() {
  const byId = document.getElementById("tab_link_summary");
  if (byId) {
    const parent = byId.closest("ul, .nav-tabs, [role='tablist']");
    if (parent) return parent;
  }

  const candidates = Array.from(
    document.querySelectorAll(".vue-tabs .nav.nav-tabs, .nav.nav-tabs, .nav-tabs, [role='tablist']")
  );

  return candidates.find((el) => /browse/i.test(el.textContent || "")) || null;
}

function findBrowseTabElement() {
  const candidates = Array.from(document.querySelectorAll("a, button, span, div")).filter((el) => {
    const text = (el.textContent || "").trim();
    return text === "Browse" && !el.querySelector("a, button");
  });

  candidates.sort((left, right) => {
    const leftScore = (left.parentElement?.textContent || "").length;
    const rightScore = (right.parentElement?.textContent || "").length;
    return leftScore - rightScore;
  });

  return candidates[0] || null;
}

function findStandaloneTabRow(browseTab) {
  let current = browseTab;
  while (current && current !== document.body) {
    const text = current.textContent || "";
    if (/Browse/i.test(text) && /Result:\s*\d+\s*Nodes?/i.test(text)) {
      return current;
    }
    current = current.parentElement;
  }

  return browseTab.parentElement;
}

function findStandalonePanelRoot(tabRow) {
  let current = tabRow;
  while (current && current !== document.body) {
    const siblings = Array.from(current.children || []);
    const hasLargeContent = siblings.some((child) => {
      if (child === tabRow) return false;
      if (child.querySelector?.("table, tbody, [role='table']")) return true;
      return (child.textContent || "").trim().length > 200;
    });

    if (hasLargeContent) {
      return current;
    }

    current = current.parentElement;
  }

  return tabRow.parentElement;
}

function findTabContent(tabList) {
  if (!tabList) return null;

  const vueTabsRoot = tabList.closest(".vue-tabs");
  if (vueTabsRoot) {
    const content = vueTabsRoot.querySelector(".tab-content");
    if (content) return content;
  }

  const nearestPanel = tabList.parentElement;
  if (nearestPanel) {
    const content = nearestPanel.querySelector(".tab-content");
    if (content) return content;
  }

  return document.querySelector(".tab-content");
}

function activateTab(tabList, tabContent, activeTab, activePaneId) {
  tabList.querySelectorAll("li").forEach((li) => li.classList.remove("active"));
  activeTab.classList.add("active");

  tabContent.querySelectorAll(".tab-pane").forEach((pane) => pane.classList.remove("active", "in"));
  const pane = document.getElementById(activePaneId);
  if (pane) pane.classList.add("active", "in");
}

function start() {
  ensureVisualNodesTab();
  const project = detectProjectName();
  injectBrowseCustomTags(project);

  window.addEventListener("rvn:tag-created", (event) => {
    const tag = event?.detail?.tag;
    addStoredCustomTag(project, tag);
    injectBrowseCustomTags(project);
  });

  window.addEventListener("rnr:custom-tag-created", (event) => {
    const tag = event?.detail?.tag;
    const tagProject = event?.detail?.project || project;
    addStoredCustomTag(tagProject, tag);
    injectBrowseCustomTags(tagProject);
  });

  const observer = new MutationObserver(() => {
    ensureVisualNodesTab();
    injectBrowseCustomTags(project);
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start);
} else {
  start();
}

window.addEventListener("load.rundeck.page", ensureVisualNodesTab);
