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

A plugin is a program that is downloaded from its address each time that the tab opens, so it needs the network. It can read and change the models that you open with the plugins, and send them to the site that it comes from. It cannot connect to other sites without asking you, nor read your other files, unless you allow it to install Python packages. Only install plugins that you trust. They are installed for you, and not for a folder: opening a folder of someone else never installs one.

Some plugins bring Python packages of their own. The first time, VS Code asks if you allow it. In the web IDE that code stays inside the browser, but here it is not isolated: it can read, change and delete your files, as any program that you run. Only allow it if you trust who made the plugin. A plugin can only install the packages that are in its own folder of its site, and it is allowed until you uninstall it.

Some plugins connect to other sites, or to a program in your computer such as a server of language models. VS Code asks you the first time for each plugin and each address. If you allow it, the plugin can send the model there. It is allowed until you uninstall the plugin, or choose *Forget Where It May Connect To* in **Manage Plugins…**. The plugins share a tab, so what one is allowed could be used by another one: only install plugins that you trust.

## Making one

It is the same as for the web IDE: see [how to write a plugin](https://github.com/flamapy/flamapy-ide/blob/develop/docs/plugin-authoring.md). In VS Code a plugin cannot:

- open other kinds of files (`fileHandlers`)
- install the Python packages of other sites, or remove the solvers. Those next to the file of the plugin need the permission of the user: `call('installPlugin', …)` with their `https` addresses, not `blob:` ones
- load from `localhost` in a worker, although it can from the page
- connect with `fetch` to sites other than its own, and those of the other installed plugins. For the others there is a service, that asks the user:

```js
const network = services.get('flamapy.network'); // only in VS Code, since 1.3.0
const connect = network.fetchFor(import.meta.url);
const response = await connect('http://localhost:8000/v1/models');
```

It works like `fetch`, and there are no limits of CORS. A site may only send a request on to public `https` addresses, and the key does not go with it.
