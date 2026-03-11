<h1 align="center">Rundeck Node Tagging Management Plugin</h1>

<p align="center">
  <strong>Adds Node Groups and Node Management tabs for tag-based node visualization, technical service grouping, and relationship mapping.</strong>
</p>

<p align="center">
  <a href="#installation">Installation</a> •
  <a href="#features">Features</a> •
  <a href="#usage">Usage</a> •
  <a href="#build-from-source">Build</a> •
  <a href="#release-notes">Release Notes</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Rundeck-Community-5C9E3D?logo=rundeck&logoColor=white" alt="Rundeck Community"/>
  <img src="https://img.shields.io/badge/Plugin-UI_Node_Management-0F1E57" alt="UI Node Management"/>
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License"/>
</p>

---

## Overview

This plugin extends the **Nodes** page with two additional tabs:

- `Node Groups`
- `Node Management`

It provides:

- visual tag-based grouping of nodes
- interactive technical service creation
- drag-and-drop node to group assignment
- group-to-group relation management
- multi-select and runbook handoff
- client-side topology visualization with multiple layouts

The plugin stays within Rundeck’s existing UI/plugin model. It does not require database schema changes or extra backend services.

## Features

- Adds `Node Groups` beside the native `Browse` tab
- Adds `Node Management` for topology-style visualization
- Supports technical-service tags and custom group persistence
- Supports node-to-group drag and drop
- Supports group-to-group relationships
- Supports right-click actions on nodes and relations
- Supports diagram layouts:
  - `Centrally`
  - `Force-directed`
  - `Concentric`
- Supports image export from the visualizer

## Compatibility

| Platform | Version |
|----------|---------|
| Rundeck Community | 5.x |
| Runbook Automation (Self-Hosted) | 5.x |

## Installation

Download the latest JAR from [Releases](https://github.com/rundecktoolkit/node-tagging-management/releases) and install it through Rundeck:

1. Open **System Menu -> Plugins -> Upload Plugin**
2. Upload `node-tagging-management-1.0.0.jar`
3. Reload Rundeck if your deployment does not hot-load UI plugins

## Uninstall

1. Open **System Menu -> Plugins**
2. Remove or disable `node-tagging-management`
3. Restart Rundeck if required by your deployment

## Usage

### Node Groups

- browse nodes grouped by imported and custom tags
- create new tag groups
- assign selected nodes to a tag group

### Node Management

- select one or more tag groups
- visualize them as star clusters or alternative layouts
- drag nodes onto other groups to add additional tags
- create and remove relationships between groups
- right-click nodes for context actions such as ping and node details

## Persistence Model

- Imported inventory tags come from Rundeck inventory/resources APIs
- Custom tags and custom relations are persisted client-side per project
- If a writable inventory endpoint is available in the host environment, the plugin can use it
- If not, the plugin still remains installable and functional as a UI layer

## Build from Source

### Requirements

- Java 11+
- Docker, or local Node.js 20+ available for the frontend build

### Commands

```bash
./gradlew clean jar
```

Output:

```text
build/libs/node-tagging-management-1.0.0.jar
```

If building in an environment without local Java/Node, you can build in Docker:

```bash
docker run --rm \
  -v "$PWD:/workspace" \
  -w /workspace \
  gradle:8.10.2-jdk11 \
  bash -lc "./gradlew clean jar"
```

## Repository Layout

```text
node-tagging-management/
  build.gradle
  settings.gradle
  gradlew
  gradlew.bat
  docs/
    release-notes-v1.0.0.md
  src/
    main/java/com/rundecktoolkit/plugin/ui/NodeTaggingManagementUIPlugin.java
    ...
  build/libs/node-tagging-management-1.0.0.jar
```

## Release Notes

- [v1.0.0](./docs/release-notes-v1.0.0.md)

## Support

- Issues: [GitHub Issues](https://github.com/rundecktoolkit/node-tagging-management/issues)
- Reference packaging style: [plugin-active-jobs-indicator](https://github.com/rundecktoolkit/plugin-active-jobs-indicator)

## License

MIT License - see [LICENSE](./LICENSE)

---

<p align="center">
  <sub>Part of <a href="https://github.com/rundecktoolkit">rundecktoolkit</a> — Community plugins for Rundeck</sub>
</p>
