# Testing the products

![The tests of four products, and the feature that makes two of them fail](testing.png)

You give a command, and the extension runs it in each product of a [product line](product-lines.md). It works for any language: `npm test`, `pytest`, `docker compose config`, `make`…

**Generate and Test the Products…** (or the **Testing** view of VS Code, where you can choose some products only):

1. Generates the products whose configuration is valid. It asks before replacing files that you changed.
2. Runs the command in the folder of each one, `products/<configuration>`. The variable `FLAMAPY_PRODUCT` has its name.
3. A product passes when the command ends with the code 0.

The first time it asks for the command, and saves it in the settings of the workspace. The output of each product is in the **Test Results** panel. Stopping the run also ends what the command started.

| Setting | |
|---|---|
| `flamapy.testCommand` | The command |
| `flamapy.testTimeout` | Seconds that a product can take. 300 by default |
| `flamapy.testJobs` | How many products are tested at the same time. 1 by default: more is faster, if the products do not use the same port or file |

To have products that cover the features, see [Many configurations](many-configurations.md).

## Which features are the reason?

When some products fail and others pass, the **Results** panel says what only the ones that fail have: a feature, the absence of one, or a pair.

> - with 'Search': 2 of the 2 that fail

Often several features could be the reason, because they are always together in the products that you tested:

> - with 'Pay': 1 of the 1 that fail. In these products it is the same as with 'Search'

Then, **Create Configurations to Tell Them Apart** makes products that have one and not the others, as far as the model allows it. Test again, and the list gets shorter.

It is a clue and not a proof: it only knows the products that were tested. It does not look at the values of numbers and texts, nor at three or more features together.

## Safety

The command runs on your computer, like any task of VS Code. So the tests, and the command of the settings, only work in [workspaces that you trust](https://code.visualstudio.com/docs/editor/workspace-trust).
