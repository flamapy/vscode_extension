# Flamapy IDE for VS Code: guide

One page for each part of the extension. Every command is in the Command Palette (`F1`), under **Flamapy:**.

| Page | What it is about |
|---|---|
| [Models](models.md) | Problems while you type, dead features and other defects, quick fixes, completion, editing from the graph, renaming a feature everywhere, models in several files |
| [Analysis](analysis.md) | Operations, solvers, stopping a long operation, the graph, the charts and the metrics |
| [Comparing versions](comparing.md) | What a change of the model does to the products |
| [Configurations](configurations.md) | The configuration editor: what your decisions imply, why, conflicts, numbers and instances |
| [Product lines](product-lines.md) | Templates, the mapping, and generating the products |
| [Many configurations](many-configurations.md) | Creating configurations for testing, features that none uses, and the table of configurations |
| [Testing the products](testing-products.md) | Running a command in each product, and finding the features that make some fail |
| [Import, export and sharing](sharing.md) | Other formats, links, UVLHub and the web configurator |
| [Plugins](plugins.md) | Installing the plugins of the web IDE, such as FeatureDraw |
| [Settings and privacy](settings.md) | Where the operations run, and what leaves your computer |

**Open the Guide** opens this page inside VS Code.

## In five minutes

1. Run **New Product Line from an Example…**, choose *Ice creams*, and a folder of your workspace.
2. In the Flamapy view of the activity bar, look at **Product Line**: it has three configurations.
3. Click `cone`. The **Configuration** view shows its features. Click some, and see what they imply.
4. Run **Generate All the Products**. The results are in `products`.
