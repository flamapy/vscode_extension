# Change Log

## [1.3.1] - 2026-12-27

### Fixed

- Counts of more than 4,300 digits, which large models have, failed with an error.
- With a remote server, counts of more than 16 digits were rounded, and the largest ones were shown as "Infinity".

## [1.3.0] - 2026-12-25

### Added

- A plugin can connect to other sites, or to a server in your computer, if you allow it. VS Code asks once for each plugin and address, and **Manage Plugins…** takes it back.

### Fixed

- Two settings that a plugin changed at almost the same time could leave only the last one.

## [1.2.0] - 2026-12-25

### Added

- A plugin can install the Python packages that it brings, if you allow it. VS Code asks the first time, because that code can read and change your files.

## [1.1.2] - 2026-12-24

### Security

- A plugin could install a Python package from an address in the engine, although the guide says that it cannot. Now it can only ask the engine for its analyses.

### Changed

- flamapy 3.0.0.dev3.

### Fixed

- The limits of a Real feature were infinite when they had more than four decimals or were strict, as in `T < 5`.
- `sum` and `avg` take an attribute that is inside another one, as in `sum(cost.price)`.
- When Z3 could not decide, the answer was that there were no configurations. Now it says that it could not.

## [1.1.1] - 2026-12-24

### Changed

- flamapy 3.0.0.dev2.

### Fixed

- On a model with infinite configurations, counting them, listing them or optimizing its attributes never ended. Now it says which feature or attribute has to be limited.
- The statistics of the distribution chart were missing when there were too many configurations.

## [1.1.0] - 2026-12-24

### Added

- The plugins of the web IDE work here too, from the same address. For example FeatureDraw, to draw the model, change it from the drawing, and save the drawing. **Manage Plugins…** installs them.
- From the graph: delete a feature, with what it takes with it shown before, and make a feature mandatory or optional.
- The graph marks the features that an operation finds.
- A message when flamapy cannot start, with the reason and a button to start it again.

### Fixed

- In the configuration editor, a click right after another could take the value from before the first one.
- On Linux, what other programs changed in a product line that was just created was not always seen.

## [1.0.0] - 2026-12-24

### Added

- Product lines: create one from an example, generate and preview its products with UVengine, and see where the templates use each feature.
- A configuration editor that says why a configuration is not valid, also with numbers, texts and features with several instances.
- The configuration editor selects and rules out what the constraints imply, says why, counts the configurations that are left, fixes conflicts and completes the rest.
- Dead features, false optional features and redundant constraints as problems, with their reasons. Also those that come from numbers and attributes.
- Go to definition, references and renaming of features, in the whole product line.
- Many configurations at once: every feature, every pair, every three, random or all. Warnings about the features that no configuration has, or that all have, and a table of features and configurations.
- Comparison of a model with an older version: refactoring, generalization, specialization or neither. It also says which configurations stop being valid, and fixes them.
- Tests of the products with a command of yours, in the Testing view, and a search for the features that make some fail.
- Products generated again on save, and a list of what would change in them.
- Models that import others: analysis, products, go to definition and renaming across the files.
- Outline, information about each feature under the mouse, and fixes for false optional features and for names with a mistake.
- From the graph: go to a feature, add one below it and rename it.
- In the graph: attributes, types, direction and open levels to choose.
- A guide, which also opens inside VS Code.
- Problems of the model while you type, completion and syntax colours for UVL.
- The graph, the charts, the feature flow map, the optimization of attributes and the metrics of the flamapy IDE.
- Import and export, samples, links to the web IDE, UVLHub and the standalone configurator.
- Solvers to choose, install and remove. Long operations can be stopped.

### Changed

- The licence is now the GPL 3, because the extension includes UVengine. It was the LGPL 3.
- flamapy 3.0 and its engine from the flamapy IDE, in a thread of its own. The operations come from the installed solvers.
- The name is Flamapy IDE for VS Code, and the logo is the one of flamapy. The identifier is still `diversolab.flamapy`, so it updates the versions that are installed.
- It needs VS Code 1.90 or later.
