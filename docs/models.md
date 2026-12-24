# Models

A feature model is a `.uvl` file, in the [Universal Variability Language](https://universal-variability-language.github.io). **New Model from a Sample…** gives you one to start with.

```uvl
features
    Phone
        mandatory
            Screen
                alternative
                    Basic
                    HD
        optional
            GPS
constraints
    GPS => HD
```

## Problems while you type

Syntax errors, features declared twice, constraints about features that do not exist, and the rest of what flamapy checks. The status bar says whether the model is valid.

When a constraint has a name that is not in the model, the light bulb (`Ctrl+.`) offers the most similar features, or adds it as a new one.

## Defects of the model

When the text is valid, the extension looks for what the model says without meaning to:

| Problem | What it means |
|---|---|
| The model allows no product | The constraints contradict each other (a *void* model) |
| A feature is **dead** | No product can have it |
| A feature is **not really optional** | It is declared as optional, but every product with its parent has it (*false optional*) |
| A constraint is **redundant** | The rest of the model already implies it. It is shown dimmed, and the light bulb can **remove** it |

Each one says why: the constraints and groups that are the reason. For example, with `!Old` in the constraints:

> 'Old' is dead: no product can have it. Because of: NOT Old

It is enough to change one of the reasons.

- Of the features below a dead one only the dead one is shown.
- For a feature that is not really optional, the light bulb can **make it mandatory**. Its lines move with it.
- The search stops after about ten seconds, so with a very large model some defects may be missing. The operations of [Analysis](analysis.md) have no limit.
- Constraints with numbers, texts or attributes, such as `sum(Price) < 100`, are read by Z3, for three seconds more at most. They are left out if Z3 is not installed, or if the model has features with several instances. So are the constraints that relate different instances. A defect that is shown is always true, but there may be others.
- To turn it off: the setting `flamapy.modelDefects`.

## Writing

- **Completion** (`Ctrl+Space`): the blocks of UVL and, in the constraints, the names of the features.
- **Go to Definition** (`F12`) and **Find All References** (`Shift+F12`), also from the configurations, `mapping.csv` and the templates of a [product line](product-lines.md). In a template it also works with the names that the mapping gives to the features.

- **Outline**: the tree of features and the constraints, in the Explorer. `Ctrl+Shift+O` goes to one by its name.
- Leave the **mouse over a feature** to see what kind of feature it is, its constraints, how many configurations have it and which templates use it.

## Editing from the graph

The [graph](analysis.md) follows the text, and can change it. Only the lines that a change needs are written again, so your comments stay.

- Click the **name** of a feature to go to it in the text. The rest of its box folds what is below it.
- Right-click a feature for **Go to the Feature in the Model**, **Add a Child Feature…** and **Rename the Feature…**. A new feature goes in the group that you choose: the one that there is, or a new one.
- **Make the Feature Mandatory** or **Make the Feature Optional**: for those that are the other one. Features of an `or`, `alternative` or `[n..m]` group do not have it.
- **Delete the Feature…** also deletes what is below it and the constraints that name them. Before that, it shows them, and which other files use the features: configurations, templates or models that import this one. Those files are not changed.

`Ctrl+Z` in the text undoes them.

## Models in several files

A model can use others:

```uvl
imports
    parts.engine as e
features
    Car
        mandatory
            e.Engine
constraints
    Car => e.Electric
```

`parts.engine` is the file `parts/engine.uvl`, from the folder of this one. Its features have `e.` before their names, or `parts.engine.` without the `as`. In the configurations they are also called `e.Electric`.

- The analysis, the configurations and the products are those of the whole model. When one of the files changes, the models that import it are checked again.
- Go to definition and renaming work in all the files. When you rename a feature, the models that import it change, too.
- Defects inside an imported model are shown at the feature that uses it.
- In a template, a name with dots is written `config['e.Electric']`, or give it another name in the [mapping](product-lines.md).
- Running the operations in a [REST server](settings.md) does not support imports: only the text of the open model is sent.

## Renaming a feature

Put the cursor on its name and press `F2`, in the model, in a configuration or in `mapping.csv`. In a product line it changes:

- the model, with its constraints and with quotes if the new name needs them
- every configuration in `configs`
- the first column of `mapping.csv`
- the templates that use the feature by its name

`Shift+Enter` shows the changes before they are made. The names that the mapping gives to the features stay as they are, and so does the text of the templates that is not code. If a template uses the feature as a variable, the new name can only have letters, numbers and `_`.

The files in `products` do not change until you generate them again.

## With the language server of UVL

This extension and [UVLS](https://github.com/Universal-Variability-Language/uvl-lsp) can be installed together. Each one shows its own problems and suggestions, so some appear twice. Renaming a feature is always done by this one, because it also changes the configurations and the templates.
