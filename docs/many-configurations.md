# Many configurations

To test a product line you need products that cover its features. These tools work on the configurations of a [product line](product-lines.md), in its `configs` folder.

## Creating them

**Create Many Configurations…** (the flask, next to *Configurations*) asks what to cover, and how many to create at most:

| | |
|---|---|
| **The features that no configuration has** | Only what is missing |
| **Every feature** | A few configurations that have, together, every feature |
| **Every pair of features** | Pairwise testing: for each two features, a product with both, with only one and with none, when the model allows it |
| **Every three features** | The same with three. More configurations |
| **Random** | A sample in which each possible configuration has the same probability |
| **All** | Every configuration. If there are more than the number that you give, it creates none |

The files are called `pairs-1.uvl.json`, `random-1.uvl.json` and so on. They never replace a file, and a configuration that you already have is not created again.

If the number is not enough for all, the message says how many more there are: with fewer, not every pair is covered.

Pairs, three features, random and all use the solvers of flamapy, which need a model without numbers, texts or several instances. *Every feature* works with any model. It writes 0 or an empty text where a value is needed, and tells you which ones to look at.

## Features that they do not use

The Problems panel says, on the root of the model:

- **No configuration has these features**: no product will test them. The light bulb creates the configurations that are missing.
- **Every configuration has these features, which are optional**: nothing tests a product without them. The light bulb creates one without them.

Dead features and invalid configurations do not count.

## The table

![The table of configurations](table.png)

**Show the Table of Configurations** has a row for each feature and a column for each configuration. In a cell, ✓ is a selected feature, a number or a text is its value, and ×2 is two instances.

The list above shows only the features that make a difference, those that no configuration has, or those that all have. Click a configuration to edit it, and a feature to see it in the model.
