# Comparing versions of a model

You changed the model. Do the products that you had still exist? Are there new ones? **Compare the Model with an Older Version…** answers it, with an example. The older version can be:

- **The last commit** of the file in git
- **The saved file**, if you have changes that are not saved
- **Another model**, in another `.uvl` file

| Answer | Products | For example |
|---|---|---|
| **Refactoring** | The same | Removing a redundant constraint |
| **Generalization** | The ones that there were, and new ones | Removing a constraint, or adding an optional feature |
| **Specialization** | Some are gone, and none is new | Adding a constraint |
| Adds products and removes others | | Adding a mandatory feature |

These are the four classes of Thüm, Batory and Kästner, *Reasoning about edits to feature models* (ICSE 2009), which FeatureIDE also uses.

Two products are the same when they have the same features. So a new feature is a difference even when it is abstract, and a renamed feature is one that goes and another that comes.

## Your configurations

If the model is that of a [product line](product-lines.md), the answer also says which of its configurations stop being valid with the new version, and why.

**Fix Them** changes each one as little as it can: it leaves out the features that the model does not have any more, changes the decisions that are in conflict, and adds what is missing. The files stay open and **not saved**, so that you can look at them first.

## What is not compared

The answer lists apart what it did not compare: attributes are not part of it, and changes in constraints with arithmetic or in the type of a feature are notes. With [several instances](configurations.md) of a feature, it compares what each instance can be, and how many there can be.
