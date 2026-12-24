"""The defects of the models whose constraints have numbers, texts or attributes: reasoning.py
leaves those constraints out. They are read as flamapy does for Z3, in the thread of the engine.
"""
import time

# Of Z3, for one question: it counts steps, because a time limit needs threads.
STEPS = 3_000_000


def number_defects(request):
    """{defects, complete}: those that are not in `known`, with the reasons."""
    try:
        import z3
        from flamapy.metamodels.z3_metamodel.transformations import FmToZ3
    except ImportError:  # the user removed the solver
        return {'defects': [], 'complete': False}

    model = fm.fm_model  # noqa: F821
    limit = time.monotonic() + request.get('seconds', 3)
    constraints = list(model.get_constraints())
    tracked = []  # (formula, text, index of the constraint or None)

    class Tracked(FmToZ3):
        """The same formulas, knowing where each one comes from."""

        def _keep(self, add, text, index=None):
            formulas = self.destination_model.constraints
            before = len(formulas)
            add()
            tracked.extend((formula, text, index) for formula in formulas[before:])

        def _add_relation_formula(self, relation):
            names = ', '.join(f"'{child.name}'" for child in relation.children)
            parent = relation.parent.name
            if relation.is_mandatory():
                text = f"{names} is mandatory in '{parent}'"
            elif relation.is_optional():
                text = None
            else:
                high = 'any number' if relation.card_max == -1 else relation.card_max
                text = f"'{parent}' needs {relation.card_min} to {high} of {names}"
                if relation.card_min == relation.card_max:
                    text = f"'{parent}' needs exactly {high} of {names}"
            self._keep(lambda: FmToZ3._add_relation_formula(self, relation), text)

        def _add_constraint_formula(self, ctc):
            index = next(i for i, other in enumerate(constraints) if other is ctc)
            self._keep(lambda: FmToZ3._add_constraint_formula(self, ctc), ctc.ast.pretty_str(), index)

    z3_model = Tracked(model).transform()
    solver = z3.Solver(ctx=z3_model.ctx)
    solver.set('rlimit', STEPS)
    kept = {formula.get_id() for formula, _, _ in tracked}
    # The root, and the values of the features: they are not a reason worth saying.
    for formula in z3_model.constraints:
        if formula.get_id() not in kept:
            solver.add(formula)
    rules = {}  # name of the literal -> (literal, text, index)
    for number, (formula, text, index) in enumerate(tracked):
        literal = z3.Bool(f'__rule_{number}', ctx=z3_model.ctx)
        solver.add(z3.Implies(literal, formula))
        rules[str(literal)] = (literal, text, index)
    everything = [literal for literal, _, _ in rules.values()]
    state = {'complete': True}

    def ask(*assumptions):
        """True, False, or None when it is not known in time."""
        answer = None
        if time.monotonic() < limit:
            result = solver.check(*assumptions)
            answer = None if result == z3.unknown else result == z3.sat
        if answer is None:
            state['complete'] = False
        return answer

    def reasons(*extra, without=None):
        """After a False: the texts of the rules that are enough for it."""
        core = [str(literal) for literal in solver.unsat_core() if str(literal) in rules]
        for name in list(core):
            fewer = [rules[other][0] for other in core if other != name]
            if time.monotonic() < limit and solver.check(*fewer, *extra) == z3.unsat:
                core.remove(name)
        used = [rules[name] for name in core if name != without and rules[name][1]]
        used.sort(key=lambda rule: rule[2] is None)  # the constraints first
        return list(dict.fromkeys(text for _, text, _ in used))

    found = []
    known = {(defect['kind'], defect.get('feature', defect.get('constraint'))) for defect in request['known']}
    first = ask(*everything)
    if first is False:
        return {'defects': [{'kind': 'void', 'feature': model.root.name, 'reasons': reasons()}], 'complete': True}
    if first is None:
        return {'defects': [], 'complete': False}

    selected = {name: info.sel for name, info in z3_model.features.items()}
    alive, optional = set(), set()

    def learn():
        """What a solution says of every feature: it is not dead, or it is really optional."""
        solution = solver.model()
        chosen = {name for name, variable in selected.items() if z3.is_true(solution.eval(variable, model_completion=True))}
        alive.update(chosen)
        optional.update(feature.name for feature in model.get_features()
                        if not feature.is_root() and feature.name not in chosen and feature.get_parent().name in chosen)

    learn()
    dead = {name for kind, name in known if kind == 'dead'}
    for feature in model.get_features():  # the parents before their children
        if feature.is_root():
            continue
        name, parent = feature.name, feature.get_parent().name
        if parent in dead:
            dead.add(name)
            continue
        if name not in alive and name not in dead:
            answer = ask(*everything, selected[name])
            if answer:
                learn()
            elif answer is False:
                dead.add(name)
                found.append({'kind': 'dead', 'feature': name, 'reasons': reasons(selected[name])})
        if name in dead or name in optional or ('falseOptional', name) in known:
            continue
        if any(relation.is_optional() and feature in relation.children for relation in feature.get_parent().get_relations()):
            against = z3.And(selected[parent], z3.Not(selected[name]))
            answer = ask(*everything, against)
            if answer:
                learn()
            elif answer is False:
                found.append({'kind': 'falseOptional', 'feature': name, 'parent': parent, 'reasons': reasons(against)})

    for key, (literal, _, index) in rules.items():
        if index is None or ('redundant', index) in known:
            continue
        against = z3.Not(tracked[int(key.rsplit('_', 1)[1])][0])
        if ask(*(other for other in everything if other is not literal), against) is False:
            found.append({'kind': 'redundant', 'constraint': index, 'reasons': reasons(against, without=key)})
    return {'defects': found, 'complete': state['complete']}


product_actions['products.numberDefects'] = lambda request: json.dumps(number_defects(request))  # noqa: F821
