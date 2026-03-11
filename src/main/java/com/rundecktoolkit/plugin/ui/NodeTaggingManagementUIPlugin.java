package com.rundecktoolkit.plugin.ui;

import com.dtolabs.rundeck.core.plugins.Plugin;
import com.dtolabs.rundeck.core.plugins.PluginException;
import com.dtolabs.rundeck.core.plugins.PluginResourceLoader;
import com.dtolabs.rundeck.plugins.ServiceNameConstants;
import com.dtolabs.rundeck.plugins.descriptions.PluginDescription;
import com.dtolabs.rundeck.plugins.rundeck.UIPlugin;

import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.List;

@Plugin(name = NodeTaggingManagementUIPlugin.PROVIDER_NAME, service = ServiceNameConstants.UI)
@PluginDescription(
    title = NodeTaggingManagementUIPlugin.PLUGIN_TITLE,
    description = NodeTaggingManagementUIPlugin.PLUGIN_DESC
)
public class NodeTaggingManagementUIPlugin implements UIPlugin, PluginResourceLoader {
    public static final String PROVIDER_NAME = "node-tagging-management";
    public static final String PLUGIN_TITLE = "Node Tagging Management";
    public static final String PLUGIN_DESC = "Adds Node Groups and Node Management tabs for tag-based node visualization and topology management.";

    private static final List<String> SCRIPTS = Arrays.asList("node-tagging-management/visual-nodes.js");
    private static final List<String> STYLES = Arrays.asList("node-tagging-management/visual-nodes.css");
    private static final List<String> ALL_RESOURCES = Arrays.asList(
        "node-tagging-management/visual-nodes.js",
        "node-tagging-management/visual-nodes.css"
    );

    @Override
    public List<String> listResources() throws PluginException, IOException {
        return ALL_RESOURCES;
    }

    @Override
    public InputStream openResourceStreamFor(final String name) throws PluginException, IOException {
        InputStream stream = this.getClass().getResourceAsStream("/" + name);
        if (stream == null) {
            stream = this.getClass().getClassLoader().getResourceAsStream(name);
        }
        if (stream == null && Thread.currentThread().getContextClassLoader() != null) {
            stream = Thread.currentThread().getContextClassLoader().getResourceAsStream(name);
        }
        return stream;
    }

    @Override
    public boolean doesApply(final String path) {
        return true;
    }

    @Override
    public List<String> resourcesForPath(final String path) {
        return ALL_RESOURCES;
    }

    @Override
    public List<String> scriptResourcesForPath(final String path) {
        return SCRIPTS;
    }

    @Override
    public List<String> styleResourcesForPath(final String path) {
        return STYLES;
    }

    @Override
    public List<String> requires(final String path) {
        return null;
    }
}
