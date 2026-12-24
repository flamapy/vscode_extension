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
- The search stops after about ten seconds, so with a very large model some defects may be missing. The operations of [Analysis](analysis.md) have no limit.
- Constraints with arithmetic, or that relate different instances of a feature, are not taken into account. A defect that is shown is always true, but there may be others.
- To turn it off: the setting `flamapy.modelDefects`.

## Writing

- **Completion** (`Ctrl+Space`): the blocks of UVL and, in the constraints, the names of the features.
- **Go to Definition** (`F12`) and **Find All References** (`Shift+F12`), also from the configurations, `mapping.csv` and the templates of a [product line](product-lines.md). In a template it also works with the names that the mapping gives to the features.

## Renaming a feature

Put the cursor on its name and press `F2`, in the model, in a configuration or in `mapping.csv`. In a product line it changes:

- the model, with its constraints and with quotes if the new name needs them
- every configuration in `configs`
- the first column of `mapping.csv`
- the templates that use the feature by its name

`Shift+Enter` shows the changes before they are made. The names that the mapping gives to the features stay as they are, and so does the text of the templates that is not code. If a template uses the feature as a variable, the new name can only have letters, numbers and `_`.

The files in `products` do not change until you generate them again.
