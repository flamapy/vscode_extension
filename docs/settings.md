# Settings and privacy

| Setting | |
|---|---|
| `flamapy.modelDefects` | Shows the [defects](models.md) of the open models as problems. On by default |
| `flamapy.generateOnSave` | Generates the [products](product-lines.md) again when you save. Off by default |
| `flamapy.testCommand`, `flamapy.testTimeout`, `flamapy.testJobs` | The [tests of the products](testing-products.md) |
| `flamapy.computeBackend` | Where the operations run: `local` (the default), inside VS Code, or `remote`, in a flamapy REST server |
| `flamapy.restApiUrl` | The address of that server. Empty is `https://rest.flamapy.org` |

## What leaves your computer

Nothing, unless you ask for it. There is no server and no telemetry. A model is only sent when you:

- set `flamapy.computeBackend` to `remote`
- copy a link and give it to someone
- send it to UVLHub
- open it with a [plugin](plugins.md) that you installed, if that plugin sends it to its site

The defects, the configuration editor, the comparison and the products are always worked out on your computer. A workspace that you do not trust cannot change where the operations run, nor generate or test products.

Installing a solver downloads it, if it does not come with the extension.
