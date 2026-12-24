# Product lines

![A product line](product-line.png)

A product line is a folder with a model, configurations and templates. From them, the extension generates one product for each configuration, with [UVengine](https://github.com/UVengine/uvengine). **New Product Line from an Example…** creates one.

| | |
|---|---|
| `model.uvl` | the [model](models.md) |
| `configs/*.uvl.json` | one [configuration](configurations.md) for each product |
| `templates/` | the files of the products |
| `mapping.csv` | optional: other names for the features in the templates |
| `products/<configuration>/` | what is generated |

## Templates

The files that end in `.jinja` (or `.jinja2`, `.j2`) are [Jinja](https://jinja.palletsprojects.com) templates, of any language: code, documents, settings. The rest are copied as they are.

```jinja
{% if GPS %}
import location
{% endif %}
```

- A feature is a variable: true, or its value. If its name has spaces: `config['Name of customer']`.
- A feature with several instances is a list: `{% for service in Services %}{{ service.Port }}{% endfor %}`.
- Templates that others include, whose name starts with `_`, or in a folder called `subtemplates`, `partials` or `includes`, are parts of others and make no file.

## The mapping

`mapping.csv` gives a feature another name in the templates, and the text to write for it:

```csv
Feature, Handler, Value
"Name of customer", CustomerName,
Vanilla, Vanilla, Vanilla 🍦
```

## Where each feature is used

**Features in the templates** lists the lines that use each feature. A name that is neither in the model nor in the mapping is shown as a problem. [Go to definition and renaming](models.md) work from here, too.

## Generating

- **Preview a Product…** shows a file as it would be, next to the one that there is. It writes nothing.
- **Generate a Product…** makes one.
- **Generate All the Products** makes every one whose configuration is valid, and says which ones are not.
- **Show What Would Change in the Products…** lists the files that would be new, different or removed if you generated them all now. Choose one to compare it. Use it to see how far a change of a template or of the model goes.

With the setting `flamapy.generateOnSave`, the products that already exist are generated again when you save the model, a configuration, the mapping or a template. A file that you changed by hand stays as it is, and the status bar says so.

To check that they work, see [Testing the products](testing-products.md).

The extension only writes in `products`, and asks before it replaces a file that you changed or that it did not generate. `products/.flamapy-products.json` remembers which ones it did. If a template fails, nothing is written.

Templates can run code, so products are only generated in [workspaces that you trust](https://code.visualstudio.com/docs/editor/workspace-trust).

The model can [import others](models.md). If the folder has several `.uvl` files, the model of the product line is `model.uvl`, or else the first one that the others do not import.
