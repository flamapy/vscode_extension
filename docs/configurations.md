# Configurations

A configuration says which features a product has. The **Configuration** view edits the one of the file that is open (`.uvl.json`) or, with a model, a new one that is not saved yet.

![The configuration editor](configuration.png)

## Choosing features

Click a feature to select it, again to deselect it, and again to leave it undecided.

| Icon | |
|---|---|
| Green ✓ | You selected it |
| Grey ✓ | Selected because of your other decisions |
| Red ✗ | You deselected it |
| Crossed circle | Not possible with your other decisions |
| Empty circle | You can choose |
| Red error | It is in conflict, or needs something |

The extension applies the whole model, not only the tree. With `GPS => HD`, selecting `GPS` also selects `HD`, and `Basic`, its alternative, is not possible any more. If you then deselect `GPS`, `HD` goes away too: the editor remembers which features you chose. It only remembers it while the file is open and nobody changes it by hand. After that, everything in the file counts as yours.

**Why?** (the question mark that appears on those features, or their tooltip) tells you which decisions and constraints are the reason:

> 'HD' has to be selected because of the decision about 'GPS'; GPS IMPLIES HD

The first row says whether the configuration is valid, what is missing if it is not, and how many configurations are still possible. It counts up to 1000, and only without instances or arithmetic.

## Conflicts

You can click a feature that is not possible. The view then says which decisions cannot be together, and because of what. **Fix the Conflicts of the Configuration** (the light bulb) leaves without a decision the ones that are in conflict. The last one that you made stays.

## Completing

**Complete the Configuration** (the wand) decides about the rest, with as few features as possible, and fixes the conflicts if there are any. It tells you which features need a value.

**Configure Step by Step…** asks one group at a time.

## Numbers, texts and instances

- **Set the Value…** (the pencil) changes the value of an `Integer`, `Real` or `String` feature.
- A feature with `cardinality [1..*]` can be several times in a product, each with its own configuration. **Add an Instance** (+) and **Remove the Instance** (the bin). What a decision implies is worked out inside each instance.

A constraint with arithmetic, or that relates different instances, is not used to select features. If nothing can check it, the configuration is shown as *not checked*.

## Files

**New Configuration…**, **Open a Configuration…**, **Save the Configuration** and **Clear the Configuration** are in the menu of the view. In a [product line](product-lines.md) they are in `configs`.

They use the format of UVLS and UVengine. If you edit the file by hand, the view follows, and undo works as in any file.

```json
{ "file": "model.uvl", "config": { "Phone": true, "HD": true, "GPS": false } }
```

## Operations with a configuration

**Run an Operation with the Configuration…** runs those of flamapy that start from one: whether it is valid, the products that have it (*Filter*), its *Commonality*, *Diagnosis* and *Conflict*.
