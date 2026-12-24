"""What the constraints of a model imply: for the configuration editor, the defects of the model
and the comparison of two versions.

It works on the description of the model that products.py makes. A feature with several instances,
such as `Services cardinality [1..*]`, has a scope of its own: each instance is a small
configuration. The constraints that are not logic between the features of one scope are left out,
so what this says is true, but it may not say everything. Every answer has a time limit: flamapy
cannot interrupt an operation by itself in WebAssembly.
"""
import json
import time

from pysat.solvers import Solver

# Conflicts of the solver for one question. After them, the answer is that it is not known.
BUDGET = 20000


class Scope:
    """The features of an instance of `root`, and the rules between them.

    Each rule is a literal that is true exactly when the rule holds. With them as assumptions the
    solver says which ones are the reason of an answer, and can suppose that one does not hold.
    """

    def __init__(self, root, constraints, solver=None, variables=None, count=None):
        self.root = root
        self.solver = solver or Solver(name='glucose4')
        self.variables = {} if variables is None else variables
        self.count = [0] if count is None else count  # shared by the scopes of a solver
        self.features = {}
        self.parents = {}
        self.repeated = {}
        self.rules = []  # (literal, text, index of the constraint or None)
        self._collect(root)
        self._rule(self.variable(root['name']), f"'{root['name']}' is the root")
        for feature in list(self.features.values()):
            if feature['name'] not in self.repeated:
                self._groups(feature)
        for index, constraint in enumerate(constraints):
            if logic(constraint['formula']) and all(name in self.features for name in constraint['features']):
                if self.root['name'] in constraint['features'] and len(constraint['features']) == 1 and root.get('instances'):
                    continue  # about the feature itself: it is of the scope above
                self._rule(self._formula(constraint['formula']), constraint['text'], index)
        # One literal for all the rules of the tree, and one for all the rules: with thousands of
        # assumptions a question is slow. Each rule on its own is only for the reasons.
        self.tree, self.all = self._new(), self._new()
        self.solver.add_clause([-self.all, self.tree])
        for literal, _, constraint in self.rules:
            self.solver.add_clause([-(self.tree if constraint is None else self.all), literal])

    def _collect(self, feature, parent=None):
        self.features[feature['name']] = feature
        self.parents[feature['name']] = parent
        if parent and feature['instances']:
            self.repeated[feature['name']] = feature
            return
        for group in feature['groups']:
            for child in group['children']:
                self._collect(child, feature['name'])

    # --- Formulas: a literal that is true exactly when the formula is ---

    def variable(self, name):
        if name not in self.variables:
            self.variables[name] = self._new()
        return self.variables[name]

    def _new(self):
        self.count[0] += 1
        return self.count[0]

    def all_of(self, literals):
        if len(literals) == 1:
            return literals[0]
        result = self._new()
        for literal in literals:
            self.solver.add_clause([-result, literal])
        self.solver.add_clause([result, *(-literal for literal in literals)])
        return result

    def any_of(self, literals):
        return -self.all_of([-literal for literal in literals])

    def _at_least(self, literals, number):
        if number <= 0:
            return self.all_of([])
        if number > len(literals):
            return -self.all_of([])
        if number == 1:
            return self.any_of(literals)
        # reached[j]: at least j + 1 of the literals so far.
        reached = []
        for literal in literals:
            step = []
            for j in range(min(len(reached) + 1, number)):
                more = literal if j == 0 else self.all_of([literal, reached[j - 1]])
                step.append(self.any_of([reached[j], more]) if j < len(reached) else more)
            reached = step
        return reached[number - 1]

    def _formula(self, formula):
        if 'feature' in formula:
            return self.variable(formula['feature'])
        args = [self._formula(arg) for arg in formula['args']]
        operator = formula['op']
        if operator == 'NOT':
            return -args[0]
        a, b = args
        if operator == 'AND':
            return self.all_of([a, b])
        if operator == 'OR':
            return self.any_of([a, b])
        if operator in ('REQUIRES', 'IMPLIES'):
            return self.any_of([-a, b])
        if operator == 'EXCLUDES':
            return self.any_of([-a, -b])
        same = self.all_of([self.any_of([-a, b]), self.any_of([a, -b])])
        return same if operator == 'EQUIVALENCE' else -same

    def _rule(self, literal, text, constraint=None):
        self.rules.append((literal, text, constraint))

    def _groups(self, parent):
        above = self.variable(parent['name'])
        for group in parent['groups']:
            children = group['children']
            literals = [self.variable(child['name']) for child in children]
            for child, literal in zip(children, literals):
                self._rule(self.any_of([-literal, above]), f"'{child['name']}' is below '{parent['name']}'")
            low, high = group['cardinality']
            # A repeated feature that needs no instance is there without any.
            low -= sum(1 for child in children if child['instances'] and child['instances'][0] == 0)
            names = ', '.join(f"'{child['name']}'" for child in children)
            if low > 0:
                text = f"'{children[0]['name']}' is mandatory in '{parent['name']}'" if len(children) == 1 \
                    else f"'{parent['name']}' needs at least {low} of {names}"
                self._rule(self.any_of([-above, self._at_least(literals, low)]), text)
            if high is not None and high < len(children):
                self._rule(
                    self.any_of([-above, -self._at_least(literals, high + 1)]),
                    f"'{parent['name']}' allows only {high} of {names}",
                )

    # --- Questions ---

    def assumptions(self):
        return [literal for literal, _, _ in self.rules]

    def solve(self, assumptions):
        """True, False, or None when it is too hard."""
        self.solver.conf_budget(BUDGET)
        return self.solver.solve_limited(assumptions=assumptions)

    def selected(self):
        """The variables that are true in the last solution."""
        return {literal for literal in self.solver.get_model() if literal > 0}

    def core(self, limit):
        """The assumptions that are the reason of the last False. Fewer, while there is time."""
        core = list(self.solver.get_core() or [])
        for literal in list(core):
            if time.monotonic() > limit:
                break
            fewer = [other for other in core if other != literal]
            if self.solve(fewer) is False:
                core = [other for other in core if other in set(self.solver.get_core() or [])]
        return set(core)

    def reasons(self, core):
        """The rules of a core. That a feature is below its parent only when it is all there is."""
        used = [(text, constraint) for literal, text, constraint in self.rules if literal in core]
        clear = [text for text, constraint in used if constraint is not None]
        clear += [text for text, constraint in used if constraint is None and "is below" not in text and "is the root" not in text]
        return clear or [text for text, _ in used if 'is the root' not in text]

    def decisions(self, values):
        """name -> literal of what is decided in a configuration."""
        decided = {}
        for name, value in values.items():
            if name not in self.features or name == self.root['name'] or value is None or value == []:
                continue
            literal = self.variable(name)
            decided[name] = -literal if value is False else literal
        return decided

    def forced(self, assumptions, names, limit):
        """name -> whether it has to be selected, for those of `names` that have only one option.

        None when nothing satisfies the assumptions."""
        answer = self.solve(assumptions)
        if answer is not True:
            return None if answer is False else {}
        first = self.selected()
        free, last = {}, {}
        for name in names:
            literal = self.variable(name)
            free[name] = literal if literal in first else -literal
        # What the solver gets without searching.
        _, implied = self.solver.propagate(assumptions=assumptions)
        implied = set(implied or [])
        result = {name: literal > 0 for name, literal in free.items() if literal in implied}
        for name in result:
            del free[name]
        while free and time.monotonic() < limit:
            # The solver tries these values first, so each solution frees as many as it can.
            if last != free.keys():
                self.solver.set_phases([-literal for literal in free.values()])
                last = free.keys()
            name, literal = next(iter(free.items()))
            del free[name]
            answer = self.solve([*assumptions, -literal])
            if answer is False:
                result[name] = literal > 0
            elif answer:
                other = self.selected()
                free = {rest: value for rest, value in free.items() if (abs(value) in other) == (value > 0)}
        return result


def logic(formula):
    return formula is not None and ('feature' in formula or all(logic(arg) for arg in formula['args']))


class Model:
    """The scopes of a model, by the name of their root."""

    def __init__(self, description):
        self.constraints = description['constraints']
        self.root = description['root']
        self._scopes = {}

    def scope(self, feature):
        if feature['name'] not in self._scopes:
            self._scopes[feature['name']] = Scope(feature, self.constraints)
        return self._scopes[feature['name']]

    def all_scopes(self, feature=None):
        scope = self.scope(feature or self.root)
        yield scope
        for repeated in scope.repeated.values():
            yield from self.all_scopes(repeated)


_last = (None, None)


def _model(description):
    """The last model stays: the configuration editor asks about it at every click."""
    global _last
    key = json.dumps(description, sort_keys=True)
    if _last[0] != key:
        _last = (key, Model(description))
    return _last[1]


def _instances(scope, values, path):
    """The instances in a configuration: (feature, their values, their path)."""
    for name, feature in scope.repeated.items():
        listed = values.get(name)
        for index, instance in enumerate(listed if isinstance(listed, list) else []):
            if isinstance(instance, dict):
                yield feature, instance, [*path, name, index]


# --- The configuration editor --------------------------------------------------------------

def propagate(request):
    """What the decisions of a configuration imply, for each of its instances:
    [{path, selected, deselected, conflict: {features, reasons} or None}]."""
    model, limit = _model(request['model']), time.monotonic() + request.get('seconds', 1)
    results = []

    def visit(feature, values, path):
        scope = model.scope(feature)
        decided = scope.decisions(values)
        assumptions = [scope.all, *decided.values()]
        open_names = [name for name in scope.features if name not in decided and name != feature['name']]
        forced = scope.forced(assumptions, open_names, limit)
        result = {'path': path, 'selected': [], 'deselected': [], 'conflict': None}
        if forced is None:
            scope.solve(scope.assumptions() + list(decided.values()))
            core = scope.core(limit)
            result['conflict'] = {
                'features': [name for name, literal in decided.items() if literal in core],
                'reasons': scope.reasons(core),
            }
        else:
            result['selected'] = [name for name, value in forced.items() if value]
            result['deselected'] = [name for name, value in forced.items() if not value]
        results.append(result)
        for repeated, instance, below in _instances(scope, values, path):
            visit(repeated, instance, below)

    visit(model.root, request['config'], [])
    return results


def count(request, most=1000, seconds=0.3):
    """{'number', 'exact'}: how many configurations have these decisions. Null when the instances
    or the constraints that this module leaves out make it another number."""
    model = _model(request['model'])
    scope = model.scope(model.root)
    if scope.repeated or sum(1 for rule in scope.rules if rule[2] is not None) < len(model.constraints):
        return None
    decided = scope.decisions(request['config'])
    forced = scope.forced([scope.all, *decided.values()], [name for name in scope.features if name not in decided],
                          time.monotonic() + seconds)
    if forced is None:
        return None
    decided.update({name: scope.variable(name) if value else -scope.variable(name) for name, value in forced.items()})
    names = [name for name in scope.features if name not in decided and name != model.root['name']]
    if not names:
        return {'number': 1, 'exact': True}
    # Only for this count: each configuration found is forbidden while this literal is assumed.
    counting = scope._new()
    literals = [scope.variable(name) for name in names]
    assumptions = [counting, scope.all, *decided.values()]
    limit, number = time.monotonic() + seconds, 0
    try:
        while number < most and time.monotonic() < limit:
            answer = scope.solve(assumptions)
            if not answer:
                return {'number': number, 'exact': answer is False}
            number += 1
            chosen = scope.selected()
            scope.solver.add_clause([-counting, *(-literal if literal in chosen else literal for literal in literals)])
        return {'number': number, 'exact': False}
    finally:
        scope.solver.add_clause([-counting])


def explain(request):
    """Why the decisions of an instance leave only one option for a feature."""
    model, limit = _model(request['model']), time.monotonic() + request.get('seconds', 1)
    scope, values = model.scope(model.root), request['config']
    path = request['path']
    for name, index in zip(path[::2], path[1::2]):
        values = values[name][index]
        scope = model.scope(scope.repeated[name])
    literal = scope.variable(request['feature'])
    decided = scope.decisions({name: value for name, value in values.items() if name != request['feature']})
    against = -literal if request['selected'] else literal
    if scope.solve([*scope.assumptions(), *decided.values(), against]) is not False:
        return None
    core = scope.core(limit)
    return {
        'features': [name for name, decision in decided.items() if decision in core],
        'reasons': scope.reasons(core),
    }


def _complete(model, feature, values, dropped, needs, path=(), latest=None, only_fix=False, defaults=False):
    """The values, without the decisions that are in conflict with the others, and with the
    fewest features that make them a whole configuration."""
    scope = model.scope(feature)
    decided = scope.decisions(values)
    if latest in decided:  # what the user chose last wins
        decided = {latest: decided[latest], **decided}
    assumptions = [scope.all]
    if scope.solve(assumptions) is not True:
        raise ValueError('The model allows no configuration.')
    kept = {}
    if scope.solve([*assumptions, *decided.values()]) is True:
        kept = decided
    else:
        for name, literal in decided.items():
            if scope.solve([*assumptions, *kept.values(), literal]) is True:
                kept[name] = literal
            else:
                dropped.append(name)
    if only_fix:
        result = {name: value for name, value in values.items() if name not in decided or name in kept}
        for repeated, instance, below in _instances(scope, result, []):
            result[below[0]] = list(result[below[0]])
            result[below[0]][below[1]] = _complete(model, repeated, instance, dropped, needs, only_fix=True)
        return result
    assumptions += kept.values()
    # Those that need a value first, and then the deepest: a parent goes away with its children.
    rest = [name for name in reversed(scope.features) if name not in kept and name != feature['name']]
    rest.sort(key=lambda name: scope.features[name]['type'] == 'Boolean')
    chosen = []
    for name in rest:
        literal = scope.variable(name)
        if scope.solve([*assumptions, -literal]) is True:
            assumptions.append(-literal)
        else:
            assumptions.append(literal)
            chosen.append(name)
    selected = {name for name, literal in kept.items() if literal > 0} | set(chosen) | {feature['name']}

    result = {}
    for name, value in values.items():
        if name not in scope.features:
            result[name] = value  # the check says that the model does not have it
        elif name in selected or (value is False and name not in dropped):
            result[name] = value
    for name in scope.features:
        if name not in selected:
            continue
        if name in scope.repeated:
            repeated = scope.repeated[name]
            listed = [item for item in values.get(name) or [] if isinstance(item, dict)] if name in kept else []
            low, high = repeated['instances']
            listed += [{} for _ in range(max(low, 1) - len(listed))]
            result[name] = [
                _complete(model, repeated, instance, dropped, needs, (*path, name, index), defaults=defaults)
                for index, instance in enumerate(listed if high is None else listed[:high])
            ]
        elif scope.features[name]['type'] == 'Boolean' or name == feature['name']:
            if result.get(name) is None or result[name] is False:
                result[name] = True
        elif result.get(name) is None or isinstance(result[name], bool):
            result.pop(name, None)
            needs.append(name)
            if defaults:
                result[name] = '' if scope.features[name]['type'] == 'String' else 0
    return result


def complete(request):
    """A configuration that the model allows and is as near as possible to this one. With
    `onlyFix`, only without the decisions that are in conflict. With `defaults`, the numbers and
    texts that are needed are 0 and empty."""
    dropped, needs = [], []
    config = _complete(_model(request['model']), request['model']['root'], request['config'], dropped, needs,
                       latest=request.get('latest'), only_fix=request.get('onlyFix', False), defaults=request.get('defaults', False))
    return {'config': config, 'dropped': dropped, 'needs': needs}


def cover(request):
    """Few configurations that have, together, all of these features."""
    model = _model(request['model'])
    home = {}

    def places(feature, path):
        scope = model.scope(feature)
        for name in scope.features:
            if name != feature['name'] or not path:
                home.setdefault(name, (scope, path))
        for name, repeated in scope.repeated.items():
            places(repeated, [*path, name])

    places(model.root, [])

    def possible(feature, values):
        scope = model.scope(feature)
        return scope.solve([scope.all, *scope.decisions(values).values()]) is True and all(
            possible(repeated, instance) for repeated, instance, _ in _instances(scope, values, []))

    def with_feature(config, name):
        """The configuration with the feature too, or None."""
        copy = json.loads(json.dumps(config))
        values = copy
        for container in home[name][1]:
            values = values.setdefault(container, [{}])[0]
        values[name] = [{}] if name in home[name][0].repeated else True
        return copy if possible(model.root, copy) else None

    remaining, configs, impossible = [name for name in request['features'] if name in home], [], []
    while remaining and len(configs) < request.get('most', 100):
        config, covered = {}, []
        for name in remaining:
            more = with_feature(config, name)
            if more is not None:
                config = more
                covered.append(name)
        if not covered:
            impossible = remaining
            break
        remaining = [name for name in remaining if name not in covered]
        configs.append(_complete(model, model.root, config, [], [], defaults=True))
    return {'configs': configs, 'impossible': impossible}


# --- The model -----------------------------------------------------------------------------

def defects(request):
    """[{kind: void, dead, falseOptional or redundant, feature or constraint, reasons}], and
    whether there was time for all."""
    model, limit = _model(request['model']), time.monotonic() + request.get('seconds', 10)
    found = []
    complete_answer = True
    for scope in model.all_scopes():
        root = scope.root['name']
        assumptions = scope.assumptions()
        if scope.solve(assumptions) is False:
            kind = 'void' if scope.root is model.root else 'dead'
            found.append({'kind': kind, 'feature': root, 'reasons': scope.reasons(scope.core(limit))})
            if kind == 'void':
                return {'defects': found, 'complete': True}
            continue
        names = [name for name in scope.features if name != root]
        forced = scope.forced([scope.all], names, limit) or {}
        dead = {name for name, value in forced.items() if not value}
        for name in names:
            if time.monotonic() > limit:
                complete_answer = False
                break
            parent = scope.parents[name]
            literal = scope.variable(name)
            if name in dead:
                if parent not in dead:  # what is below a dead feature is dead too
                    scope.solve([*assumptions, literal])
                    found.append({'kind': 'dead', 'feature': name, 'reasons': scope.reasons(scope.core(limit))})
                continue
            group = next(group for group in scope.features[parent]['groups'] if scope.features[name] in group['children'])
            if len(group['children']) == 1 and group['cardinality'][0] == 0 and parent not in dead \
                    and scope.solve([scope.all, scope.variable(parent), -literal]) is False:
                scope.solve([*assumptions, scope.variable(parent), -literal])
                found.append({'kind': 'falseOptional', 'feature': name, 'parent': parent,
                              'reasons': scope.reasons(scope.core(limit))})
        rules = {constraint: literal for literal, _, constraint in scope.rules if constraint is not None}
        for constraint, literal in rules.items():
            if time.monotonic() > limit:
                complete_answer = False
                break
            others = [other for index, other in rules.items() if index != constraint]
            if scope.solve([scope.tree, *others, -literal]) is False:
                scope.solve([*(other for other in assumptions if other != literal), -literal])
                found.append({'kind': 'redundant', 'constraint': constraint,
                              'reasons': scope.reasons(scope.core(limit) - {-literal})})
    return {'defects': found, 'complete': complete_answer}


def compare(request):
    """The products that a new version of a model adds and removes, with an example of each:
    {added: [{scope, product}], removed: [...], notes: [...]}."""
    old, new = request['old'], request['new']
    added, removed, notes = [], [], []
    limit = time.monotonic() + request.get('seconds', 30)

    def other_constraints(description):
        used = set()
        for scope in Model(description).all_scopes():
            used |= {constraint for _, _, constraint in scope.rules}
        return {item['text'] for index, item in enumerate(description['constraints']) if index not in used}

    if other_constraints(old) != other_constraints(new):
        notes.append('Some constraints changed that are not logic between features: '
                     + '; '.join(sorted(other_constraints(old) ^ other_constraints(new))))

    def visit(before, after, where):
        solver, variables, count = Solver(name='glucose4'), {}, [0]
        scopes = [Scope(root, constraints, solver, variables, count)
                  for root, constraints in ((before, old['constraints']), (after, new['constraints']))]
        names = [set(scope.features) for scope in scopes]
        for this, that, results in ((1, 0, added), (0, 1, removed)):
            # A feature that only the other version has is not in the products of this one.
            absent = [-variables[name] for name in sorted(names[that] - names[this])]
            present = [variables[name] for name in sorted(names[this] - names[that])]
            assumptions = [scopes[this].all, *absent]
            # A product of this one breaks a rule of the other: the rules that both have, it does not.
            same = {text for _, text, _ in scopes[this].rules}
            broken = [-literal for literal, text, _ in scopes[that].rules if text not in same]
            unknown = False
            for literal in [*present, *broken]:
                answer = scopes[this].solve([*assumptions, literal]) if time.monotonic() < limit else None
                if answer:
                    chosen = scopes[this].selected()
                    results.append({'scope': where, 'product': [name for name, variable in variables.items() if variable in chosen]})
                    break
                unknown = unknown or answer is None
            else:
                if unknown:
                    notes.append('It is too hard to know if every product is the same.')
        solver.delete()
        for name in sorted(names[0] & names[1]):
            features = [scope.features[name] for scope in scopes]
            if features[0]['type'] != features[1]['type']:
                notes.append(f"'{name}' was {features[0]['type']} and is {features[1]['type']}")
            if name in (before['name'], after['name']):
                continue
            ranges = [feature['instances'] for feature in features]
            if ranges[0] and ranges[1]:
                (low, high), (new_low, new_high) = [(a, float('inf') if b is None else b) for a, b in ranges]
                if new_low < low or new_high > high:
                    added.append({'scope': name, 'product': []})
                if new_low > low or new_high < high:
                    removed.append({'scope': name, 'product': []})
                visit(features[0], features[1], name)
            elif ranges[0] or ranges[1]:
                notes.append(f"'{name}' can have several instances in only one of the versions")

    visit(old['root'], new['root'], None)
    return {'added': added, 'removed': removed, 'notes': notes}


actions = {
    name: (lambda action: lambda request: json.dumps(action(request)))(action)
    for name, action in {
        'propagate': propagate, 'count': count, 'explain': explain, 'complete': complete, 'cover': cover,
        'defects': defects, 'compare': compare,
    }.items()
}
