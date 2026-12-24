# Plugins

The plugins of the [web IDE](https://ide.flamapy.org) work here too: the same file, from the same address. None comes installed.

## Installing one

1. Open a model.
2. Run **Manage Plugins…**, choose *Install a Plugin from its Address…*, and write the address of the plugin.
3. The plugins open in a tab next to the text. **Open the Plugins** opens it again, and so do their views, which are in **Views**, in the **Operations** of the Flamapy view.

**Manage Plugins…** also uninstalls them, says why one could not be loaded, and loads again its last version.

For example, [FeatureDraw](https://www.flamapy.org/flamapyide-plugin-featuredraw/) draws the model, lets you change it from the drawing, and saves the drawing as SVG, PNG or PDF. Its address is:

```
https://www.flamapy.org/flamapyide-plugin-featuredraw/featuredraw.js
```

![A model drawn with FeatureDraw](plugins.png)

## What they do

- What a plugin changes is a change of the text of the model. Undo takes it back in one step, from the tab or from the text.
- A feature that a plugin renames is renamed in the configurations, the mapping and the templates too.
- They use the engine and the solver of the extension, and know the result of the operations that you run: FeatureDraw marks the features that an operation finds.
- *Actions…*, at the top of the tab, has the operations and the other commands that they add. The results are shown as those of flamapy.

## Before you install one

A plugin is a program that is downloaded from its address each time that the tab opens, so it needs the network. It can read and change the models that you open with the plugins, and send them to the site that it comes from. It cannot read your other files. Only install plugins that you trust. They are installed for you, and not for a folder: opening a folder of someone else never installs one.

## Making one

It is the same as for the web IDE: see [how to write a plugin](https://github.com/flamapy/flamapy-ide/blob/develop/docs/plugin-authoring.md). In VS Code a plugin cannot:

- open other kinds of files (`fileHandlers`)
- install a Python package from an address, or remove the solvers
- connect with sites other than its own, and those of the other installed plugins
