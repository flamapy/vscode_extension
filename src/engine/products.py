"""Product lines: the model as the configuration editor needs it, and the products of UVengine.

It runs after flamapy_ide.py, in the same namespace: `fm` is the model that is loaded.
"""
import json
import pathlib
import re
import shutil
import tempfile

import jinja2
import jinja2.meta
import jinja2.nodes

from flamapy.core.models.ast import ASTOperation
from uvengine import UVEngine
from uvengine.mapping_model import MappingModel

TEMPLATE = re.compile(r'\.(jinja2?|j2)$', re.IGNORECASE)
# Folders with templates that are only parts of others.
PARTS = {'subtemplates', 'partials', 'includes'}
LOGIC = {
    ASTOperation.REQUIRES, ASTOperation.IMPLIES, ASTOperation.EXCLUDES, ASTOperation.AND,
    ASTOperation.OR, ASTOperation.XOR, ASTOperation.NOT, ASTOperation.EQUIVALENCE,
}


# --- The model ---------------------------------------------------------------------------

def _range(low, high):
    return [low, None if high == -1 else high]


def _feature(node):
    return {
        'name': node.name,
        'type': node.feature_type.value,
        'abstract': bool(node.is_abstract),
        'instances': _range(node.feature_cardinality.min, node.feature_cardinality.max)
        if node.is_multifeature() else None,
        'groups': [
            {
                'cardinality': _range(relation.card_min, relation.card_max),
                'children': [_feature(child) for child in relation.children],
            }
            for relation in node.get_relations()
        ],
    }


def _formula(node, names):
    """The formula of a constraint. What is not logic between features is left to flamapy."""
    if node.data in LOGIC:
        return {
            'op': node.data.value,
            'args': [_formula(arg, names) for arg in (node.left, node.right) if arg is not None],
        }
    if not node.is_op() and node.data in names:
        return {'feature': node.data}
    return None


def describe_model(_request):
    model = fm.fm_model  # noqa: F821
    names = {feature.name for feature in model.get_features()}
    return {
        'root': _feature(model.root),
        'constraints': [
            {
                'text': constraint.ast.pretty_str(),
                'formula': _formula(constraint.ast.root, names),
                'features': sorted({str(name) for name in constraint.get_features()} & names),
            }
            for constraint in model.get_constraints()
        ],
    }


# --- Templates ---------------------------------------------------------------------------

def _environment(folder=None):
    # As UVengine makes it.
    loader = jinja2.FileSystemLoader(searchpath=folder) if folder else None
    return jinja2.Environment(loader=loader, trim_blocks=True, lstrip_blocks=True)


def _problem(file, error):
    line = getattr(error, 'lineno', None)
    message = getattr(error, 'message', None) or str(error)
    if isinstance(error, jinja2.TemplateNotFound):
        message = f"there is no template '{error.name}'"
    return {'file': file, 'line': line, 'message': message}


def _parse(templates):
    """The templates that can be read, and the problems of the others."""
    trees, problems = {}, []
    for file, text in templates.items():
        try:
            trees[file] = _environment().parse(text)
        except jinja2.TemplateSyntaxError as error:
            problems.append(_problem(file, error))
    return trees, problems


def _included(trees):
    """The templates that others include, extend or import."""
    names = set()
    for file, tree in trees.items():
        folders = [pathlib.PurePosixPath(file).parent, *pathlib.PurePosixPath(file).parent.parents]
        for name in jinja2.meta.find_referenced_templates(tree):
            if name is None:  # an expression
                continue
            # The names are relative to the folder of the template that is rendered, which may
            # be above this one.
            names.update(str(folder / name) for folder in folders)
    return names & set(trees)


def _is_part(file, included):
    path = pathlib.PurePosixPath(file)
    return file in included or path.name.startswith('_') or bool(PARTS & set(path.parts[:-1]))


def _read_mapping(folder, text):
    if text is None:
        return None, {}
    file = folder / 'mapping.csv'
    file.write_text(text, encoding='utf-8')
    return str(file), MappingModel.load_from_file(str(file)).maps


# --- Products ----------------------------------------------------------------------------

def generate(request):
    """What UVengine makes of each template, for each configuration.

    `configurations` maps a name to the text of a `.uvl.json` file, and `templates` a path to its
    text. The result has, for each name, {'files': {path: text}, 'problems': [...]}.
    """
    templates = request['templates']
    trees, unreadable = _parse(templates)
    included = _included(trees)
    by_folder = {}
    for file in sorted(trees):
        if not _is_part(file, included):
            by_folder.setdefault(str(pathlib.PurePosixPath(file).parent), []).append(file)

    root = pathlib.Path(tempfile.mkdtemp())
    try:
        for file, text in {**request.get('imports', {}), 'model.uvl': request['model']}.items():
            path = root / file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding='utf-8')
        mapping, _ = _read_mapping(root, request.get('mapping'))
        for file, text in templates.items():
            path = root / 'templates' / file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding='utf-8')
        products = {}
        for name, configuration in request['configurations'].items():
            config = root / 'configuration.uvl.json'
            config.write_text(configuration, encoding='utf-8')
            files, problems = {}, list(unreadable)
            for group in by_folder.values():
                # UVengine finds the templates in the folder of the first one.
                paths = {str(root / 'templates' / file): file for file in group}
                try:
                    engine = UVEngine(str(root / 'model.uvl'), [str(config)], list(paths), mapping)
                    for path, content in engine.resolve_variability().items():
                        files[TEMPLATE.sub('', paths[path])] = content
                except Exception as error:  # noqa: BLE001  templates can raise anything
                    problems.append(_problem(_failed_template(error, root, paths), error))
            products[name] = {'files': files, 'problems': problems}
        return products
    finally:
        shutil.rmtree(root, ignore_errors=True)


def _failed_template(error, root, paths):
    """The template in which an error was raised: the last one of its traceback."""
    failed = getattr(error, 'filename', None)
    trace = error.__traceback__
    while trace:
        file = trace.tb_frame.f_code.co_filename
        if file.startswith(str(root)):
            failed = file
            if getattr(error, 'lineno', None) is None:
                try:
                    error.lineno = trace.tb_lineno
                except AttributeError:
                    pass
        trace = trace.tb_next
    if failed and failed.startswith(str(root / 'templates')):
        return str(pathlib.PurePosixPath(failed).relative_to(root / 'templates'))
    return next(iter(paths.values()))


# --- Traceability ------------------------------------------------------------------------

def _loop_names(trees):
    """The names that the loops of all the templates give to the items of a list of the
    configuration: 'service' in `for service in Services`. A template that others include uses
    them without a loop of its own."""
    names = set()
    for tree in trees.values():
        for loop in tree.find_all(jinja2.nodes.For):
            source = loop.iter
            while isinstance(source, jinja2.nodes.Filter) and source.node is not None:
                source = source.node
            if isinstance(loop.target, jinja2.nodes.Name) and isinstance(
                source, (jinja2.nodes.Name, jinja2.nodes.Getattr, jinja2.nodes.Getitem)
            ):
                names.add(loop.target.name)
    return names


def _names_used(tree, loops):
    """(name, line) of what a template reads from the configuration."""
    free = jinja2.meta.find_undeclared_variables(tree) - set(_environment().globals)
    called = {id(call.node) for call in tree.find_all(jinja2.nodes.Call)}
    for node in tree.find_all((jinja2.nodes.Name, jinja2.nodes.Getattr, jinja2.nodes.Getitem)):
        if isinstance(node, jinja2.nodes.Name):
            if node.ctx == 'load' and node.name in free - loops - {'config', 'loop'}:
                yield node.name, node.lineno
            continue
        owner = node.node
        if id(node) in called or not isinstance(owner, jinja2.nodes.Name):
            continue
        if owner.name not in loops | {'config'}:
            continue
        if isinstance(node, jinja2.nodes.Getattr):
            yield node.attr, node.lineno
        elif isinstance(node.arg, jinja2.nodes.Const) and isinstance(node.arg.value, str):
            yield node.arg.value, node.lineno


def trace(request):
    """Where the templates use each feature, and the names that are not of the model.

    `features` are the names of the model. The result has `uses`: [{feature, name, file, line}],
    `unknown`: [{name, file, line}], `problems`, `parts` (the templates that only others use)
    `unmapped`, the features of the mapping that the model does not have, and `handlers`: the
    name that the mapping gives to a feature.
    """
    features = set(request['features'])
    trees, problems = _parse(request['templates'])
    folder = pathlib.Path(tempfile.mkdtemp())
    maps, unmapped = {}, []
    try:
        maps = _read_mapping(folder, request.get('mapping'))[1]
    except Exception as error:  # noqa: BLE001
        message = str(error).replace(str(folder / 'mapping.csv'), 'mapping.csv')
        problems.append({'file': None, 'line': 1, 'message': message})
    finally:
        shutil.rmtree(folder, ignore_errors=True)

    # The templates may use a feature by its name, or by the one that the mapping gives it.
    handled = {}
    for feature, row in maps.items():
        if feature not in features:
            unmapped.append(feature)
        elif row.handler:
            handled.setdefault(row.handler.split('.', 1)[-1], []).append(feature)

    uses, unknown = [], []
    loops = _loop_names(trees)
    for file, tree in trees.items():
        for name, line in sorted(set(_names_used(tree, loops)), key=lambda use: (use[1], use[0])):
            owners = list(handled.get(name, []))
            if name in features and name not in owners:
                owners.append(name)
            where = {'name': name, 'file': file, 'line': line}
            uses.extend({'feature': feature, **where} for feature in owners)
            if not owners:
                unknown.append(where)
    included = _included(trees)
    return {
        'uses': uses,
        'unknown': unknown,
        'problems': problems,
        'parts': sorted(file for file in trees if _is_part(file, included)),
        'unmapped': unmapped,
        'handlers': {feature: [name] for name, owners in handled.items() for feature in owners},
    }


product_actions = {
    name: (lambda action: lambda request: json.dumps(action(request)))(action)
    for name, action in {
        'products.describeModel': describe_model,
        'products.generate': generate,
        'products.trace': trace,
    }.items()
}
