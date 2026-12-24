# Flamapy IDE for VS Code

Feature models in [UVL](https://universal-variability-language.github.io), from the model to the products: write them, analyse them with [flamapy](https://www.flamapy.org), configure them, and generate the products with [UVengine](https://github.com/UVengine/uvengine).

Everything runs on your computer, inside VS Code. There is nothing else to install, no server and no telemetry. Your models only leave the computer when you ask for it (a link, UVLHub, a REST server of flamapy or a plugin that you install).

**[Read the guide](docs/README.md)**: one page for each part of the extension. **Flamapy: Open the Guide** opens it inside VS Code.

![Analysis of a feature model](docs/analysis.png)

## Start

1. Install **Flamapy IDE for VS Code** from the Extensions view (its identifier is `diversolab.flamapy`). It needs VS Code 1.90 or later.
2. Open a `.uvl` file, or run **Flamapy: New Model from a Sample…** from the Command Palette (`F1`). The errors appear while you type.
3. Click the flamapy icon in the activity bar: it has the operations, the configuration, the product line and the metrics.
4. To see everything together, run **Flamapy: New Product Line from an Example…** and choose *Ice creams*.

## Models

- **Problems**: syntax errors, duplicated features and the rest of what flamapy checks, while you type. Also dead features, optional features that are not really optional, and redundant constraints, with the reason and a fix for some of them. Constraints with numbers and attributes, such as `sum(Price) < 200`, count too.
- **Writing**: syntax colours, completion, the outline of the model, and what is known about each feature under the mouse.
- **Names**: go to the definition of a feature, find its references, and rename it in the model, the configurations, the mapping and the templates at once.
- **Models in several files**: a model can import others. The analysis, the names and the products work across the files.
- **Versions**: compare a model with the last commit, and see whether the change adds or removes products, and which configurations stop being valid.
- **Operations**: those of every installed solver, in the Flamapy view of the activity bar. The solver is chosen by flamapy (*Auto*) or by you: SAT, BDD and Z3 come installed, and SDD, #SAT and others can be added with **Install or Remove Solvers…**. A notification lets you stop a long operation.
- **Graph**: the tree of features, with the attributes, the types, the direction and the levels that you choose. From it you can go to a feature in the text, add one below it, or rename it.
- **Charts**: the configuration distribution, the inclusion probabilities, the feature flow map, and the optimization of attributes.
- **Plugins**: those of the [web IDE](https://ide.flamapy.org) work here too. **Manage Plugins…** installs them from their address, such as [FeatureDraw](https://www.flamapy.org/flamapyide-plugin-featuredraw/), to draw the model and change it from the drawing.
- **Model information**: the metrics of the model, one by one.
- **Import and export**: AFM, FeatureIDE, Glencoe, JSON, SPLOT and UVL. You can also copy a link that opens the model in [ide.flamapy.org](https://ide.flamapy.org), send it to [UVLHub](https://www.uvlhub.io), and save a standalone web configurator.

## Configurations

The **Configuration** view shows the features of the model. Click one to select it, again to deselect it, and again to leave it undecided. What your decisions imply is selected or ruled out for you, and **Why?** tells you the reason. The view says at each moment whether the model allows the configuration, why not, and how many are left. It can also fix the conflicts, and complete the rest. It also supports numbers and texts, and features with several instances (`cardinality [1..*]`). **Configure Step by Step…** asks one group at a time.

![The configuration editor](docs/configuration.png)

Configurations are saved as `.uvl.json`, the format of UVLS and UVengine. If you edit the file by hand, the view follows. When a change of the model makes some of them not valid, it says which, and **Fix Them** corrects them.

## Product lines

![A product line](docs/product-line.png)

**Flamapy: New Product Line from an Example…** creates one. It is a folder with:

| | |
|---|---|
| `model.uvl` | the feature model |
| `configs/*.uvl.json` | one configuration for each product |
| `templates/` | the files of the products. Those that end in `.jinja` (or `.jinja2`, `.j2`) are [Jinja](https://jinja.palletsprojects.com) templates; the rest are copied as they are |
| `mapping.csv` | optional: the names that the templates use for the features (`Feature, Handler, Value`), as in UVengine |
| `products/<configuration>/` | what is generated |

- **Preview a Product…** compares a file with the one that there is, and writes nothing.
- **Generate a Product…** and **Generate All the Products** only take configurations that the model allows. They write only in `products`, and ask before they replace a file that you changed or that they did not generate. The file `products/.flamapy-products.json` remembers which ones they did.
- Templates that others include, whose name starts with `_`, or that are in a folder called `subtemplates`, `partials` or `includes`, are parts of others and make no file.
- **Create Many Configurations…** makes those that cover every feature, every pair or every three, or a random sample. **Show the Table of Configurations** compares them, and the features that none has are shown as problems.
- **Generate and Test the Products…** runs your command, such as `npm test`, in every product, and says which features the ones that fail have in common.
- **Show What Would Change in the Products…** lists the files that a change of a template or of the model reaches. With `flamapy.generateOnSave` they are generated when you save.
- **Features in the templates** lists where each feature is used. The names in a template that are not in the model are shown as problems.

Templates can run code, so products are only generated in [workspaces that you trust](https://code.visualstudio.com/docs/editor/workspace-trust).

### Limits

- The solvers of flamapy do not support features with several instances yet. The extension checks those configurations itself. A constraint that it cannot check (one with arithmetic, or that relates different instances) is shown as *not checked*.
- With the operations in a REST server, models that import others are not supported.
- The search for defects with numbers stops after three seconds, so in very large models it may not find all of them.

### Together with UVLS

The [language server of UVL](https://github.com/Universal-Variability-Language/uvl-lsp) can be installed too. Some problems and suggestions then appear twice.

## Settings

- `flamapy.modelDefects`: whether to show the defects of the models as problems.
- `flamapy.computeBackend`: `local` (the default), or `remote` to run the operations in a flamapy REST server, to which the models are sent.
- `flamapy.restApiUrl`: the address of that server.
- `flamapy.generateOnSave`: whether to generate the products again when you save.
- `flamapy.testCommand`, `flamapy.testTimeout` and `flamapy.testJobs`: the command that tests each product, how long it may take, and how many run at the same time.

## Development

You need Node 22, Python 3.11 or later and `make`.

```bash
npm install
npm run setup       # the submodule flamapy-ide, and the Python wheels
npm run build
npm test            # unit tests and types; they use the built engine
npm run test:e2e    # in the VS Code of this computer (VSCODE_PATH), with a profile of its own
npm run package     # flamapy-<version>.vsix
```

To release a version: set it in `package.json`, and its date in `CHANGELOG.md`. Merge `develop` into `main`. Then publish a release in GitHub from `main` whose tag is that version, such as `v1.0.0`. The workflow *Publish VS Code Extension* tests the package on Linux, Windows and macOS, and publishes that same file in the Marketplace. Run by hand, it only checks the access to the Marketplace and the tests. That access is a *Trusted Publishing* policy of the publisher for `publish.yml`, without any token.

The engine (flamapy in [Pyodide](https://pyodide.org)), the charts and the graph are those of [flamapy-ide](https://github.com/flamapy/flamapy-ide), a submodule. `src/engine` runs it in a thread of Node, `src/product` has the configurations and the products, and `src/extension` is the part of VS Code.

## Citing

If you use the analysis, cite the flamapy IDE ([10.1145/3715340.3715436](https://doi.org/10.1145/3715340.3715436)). If you generate products, cite UVengine: J. M. Horcas, M. Pinto, L. Fuentes, SPLC 2025 ([10.1145/3748269.3748486](https://doi.org/10.1145/3748269.3748486)).

## Licences

This extension is under the [GPL 3](LICENSE.md), because it includes UVengine. The package also has flamapy ([LGPL 3](LICENSE-LGPL.md)), UVengine and its two examples (GPL 3 or later), Pyodide (MPL 2.0), Jinja and MarkupSafe (BSD), and the solvers and libraries that flamapy uses, each under its own licence.
