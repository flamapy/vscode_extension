# Analysis

![Analysis of a feature model](analysis.png)

## Operations

The **Operations** view has what flamapy can answer about the active model: whether it is satisfiable, the number of configurations, core and dead features, samples and many more. Click one, or use **Run an Operation…**. If it needs something, such as the size of a sample, it asks.

The answer is in the **Results** panel, with the solver that gave it. **Copy the Result** copies it as text; a table can be pasted in a spreadsheet.

If an operation takes a moment, a notification lets you **stop** it.

## Solvers

With *Auto*, flamapy chooses the solver. **Select the Solver…** (or the status bar) lets you choose. SAT, BDD and Z3 come installed. **Install or Remove Solvers…** adds others, such as SDD and #SAT.

If flamapy cannot start, the status bar says so, with the reason under the mouse. Click there, or use **Start the Engine Again**.

## Graph and charts

Each one opens in a tab next to the model.

| Command | What it shows | Needs |
|---|---|---|
| **Show the Feature Model Graph** | The tree of features and the constraints. It follows the text while it is valid | |
| **Show the Configuration Distribution** | How many products have each number of features | BDD |
| **Show the Feature Inclusion Probabilities** | In what part of the products each feature is | BDD |
| **Show the Feature Flow Map** | How the products split among the features | BDD |
| **Optimize Attributes…** | The best products for the attributes that you choose, such as the lowest price | Z3 or SAT |

**Display options**, in the graph, chooses what it shows: the attributes and their values, the types of the features, the direction (from top to bottom, or from left to right) and how many levels are open. A closed box says how many features it hides, such as `+3`. The options are remembered for all the models.

After an operation about features, such as the dead ones, the graph **marks them**: dead features in red, false optional ones in orange and others in green. The marks go with **Clear**, or when the model changes.

## Metrics

**Model Information** has the metrics of the model, such as the depth of the tree. They are calculated when you ask: **Compute the Model Metrics**.

## Limits

The solvers of flamapy do not support features with several instances (`cardinality [1..*]`) yet, so most operations refuse those models. The [defects](models.md), the [comparison](comparing.md) and the [configuration editor](configurations.md) do support them.
