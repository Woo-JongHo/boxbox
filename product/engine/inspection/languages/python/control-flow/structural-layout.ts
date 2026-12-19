/** Read-only shape vocabulary; these findings never enter an alignment approval key. */
export const PYTHON_STRUCTURE_KINDS = [
	"one-line-suite"       ,
	"compact-dictionary"   ,
	"long-positional-call" ,
	"long-call-chain"      ,
	"long-return-tuple"    ,
	"long-expression"      ,
	"long-condition"       ,
	"statement-paragraph"  ,
] as const;

/** Runs inside the existing CPython analysis process over original AST/token coordinates. */
export const PYTHON_STRUCTURE_CHECK = String.raw`structure_seen = set()
structure_width = 120
expression_width = 80

def structure_note(n, count, kind, reason):
	end = n.lineno if kind in ('one-line-suite', 'statement-paragraph') else n.end_lineno
	key = (n.lineno, end, kind)
	if key in structure_seen: return

	structure_seen.add(key)
	layout_suggestions.append([n.lineno - 1, end - 1, max(2, count), kind, reason])

def structure_length(n):
	if n.lineno != n.end_lineno: return 0
	line = lines[n.lineno - 1].encode('utf-8')
	return len(line[n.col_offset:n.end_col_offset].decode('utf-8').expandtabs(4))

def structure_chain(n):
	count = 0
	while isinstance(n, ast.Call):
		count += 1
		if not isinstance(n.func, ast.Attribute): break
		n = n.func.value
	return count

def structure_operands(n, op):
	if not isinstance(n, ast.BinOp) or type(n.op) is not op: return 1
	return structure_operands(n.left, op) + structure_operands(n.right, op)

def structure_node(n):
	if isinstance(n, (ast.If, ast.For, ast.AsyncFor, ast.While, ast.With, ast.AsyncWith, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.ExceptHandler, ast.Try, getattr(ast, 'TryStar', ast.Try))):
		body = n.body
		valued_return_guard = isinstance(n, ast.If) and not n.orelse and len(body) == 1 and isinstance(body[0], ast.Return) and body[0].value is not None
		if body and body[0].lineno == n.lineno and not valued_return_guard:
			structure_note(n, len(body) + 1, 'one-line-suite', 'Put the compound header and its body on separate physical rows in Refactor; retain decorators, branch ownership and execution order')
		for field, keyword in (('orelse', 'else'), ('finalbody', 'finally')):
			clause = getattr(n, field, [])
			if not clause: continue
			first = clause[0]
			items = line_tokens.get(first.lineno, [])
			before = [t for t in items if t[3] <= loc(first)[0]]
			if before and before[0][:2] == (token.NAME, keyword) and before[-1][:2] == (token.OP, ':'):
				structure_note(first, len(clause) + 1, 'one-line-suite', 'Put the ' + keyword + ' header and its body on separate physical rows in Refactor; retain branch ownership and execution order')
	if isinstance(n, getattr(ast, 'match_case', ())):
		first = n.body[0]
		items = line_tokens.get(first.lineno, [])
		before = [t for t in items if t[3] <= loc(first)[0]]
		if before and before[0][:2] == (token.NAME, 'case') and before[-1][:2] == (token.OP, ':'):
			structure_note(first, len(n.body) + 1, 'one-line-suite', 'Put the case header and its body on separate physical rows in Refactor; retain pattern captures, guards and case order')
	if isinstance(n, ast.Dict):
		by_line = {}
		for key, value in zip(n.keys, n.values):
			first = key if key is not None else value
			if first.lineno == value.end_lineno:
				by_line.setdefault(first.lineno, []).append(first)
		for entries in by_line.values():
			if len(entries) >= 3:
				structure_note(entries[0], len(entries), 'compact-dictionary', 'Put comparable dictionary entries on individual rows and inspect local key/colon columns in Refactor; preserve key order, unpacking and final comma presence')
	if not hasattr(n, 'lineno') or n.lineno != n.end_lineno: return
	width = structure_length(n)
	if isinstance(n, ast.Call):
		links = structure_chain(n)
		if links >= 3 and width > expression_width:
			structure_note(n, links, 'long-call-chain', 'Consider one fluent call per row in Refactor; preserve receiver, argument evaluation and in-place mutation order')
		elif width > structure_width and len(n.args) + len(n.keywords) >= 2 and sum(k.arg is not None for k in n.keywords) < 2:
			structure_note(n, len(n.args) + len(n.keywords), 'long-positional-call', 'Consider one argument per row inside this call in Refactor; preserve nesting, evaluation order, unpacking and final comma presence')
	if isinstance(n, ast.Return) and isinstance(n.value, ast.Tuple) and len(n.value.elts) >= 3 and width > expression_width:
		structure_note(n, len(n.value.elts), 'long-return-tuple', 'Put returned tuple elements on individual rows in Refactor; preserve tuple shape, element order and lazy expression boundaries')
	if isinstance(n, ast.BinOp) and width > expression_width:
		count = structure_operands(n, type(n.op))
		if count >= 3:
			structure_note(n, count, 'long-expression', 'Consider separate operand rows in Refactor; retain original parentheses, precedence, associativity and evaluation order')
	if isinstance(n, ast.BoolOp) and width > expression_width:
		structure_note(n, len(n.values), 'long-condition', 'Consider one outer alternative per row in Refactor; preserve grouping, short-circuit order and side effects')

def structure_names(target):
	if isinstance(target, ast.Name): return {target.id}
	if isinstance(target, (ast.Tuple, ast.List)):
		return set().union(*(structure_names(item) for item in target.elts))
	return set()

def structure_paragraphs(owner, nodes):
	if isinstance(owner, (ast.Module, ast.ClassDef)) or len(nodes) < 6: return
	seen = set()
	roles = []
	definitions = []
	for n in nodes:
		names = set()
		if isinstance(n, ast.Assign):
			names = set().union(*(structure_names(target) for target in n.targets))
			role = 'CHANGE' if not names or names & seen else 'DEFINE'
		elif isinstance(n, ast.AnnAssign):
			names = structure_names(n.target)
			role = 'CHANGE' if not names or names & seen else 'DEFINE'
		elif isinstance(n, ast.AugAssign): role = 'CHANGE'
		elif isinstance(n, ast.Assert): role = 'CHECK'
		elif isinstance(n, (ast.Return, ast.Raise, ast.Break, ast.Continue)): role = 'EXIT'
		elif isinstance(n, (ast.If, ast.For, ast.AsyncFor, ast.While, ast.With, ast.AsyncWith, ast.Try, getattr(ast, 'TryStar', ast.Try), getattr(ast, 'Match', ast.If))): role = 'WHEN'
		elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)): role = 'DEFINE'
		elif isinstance(n, (ast.Global, ast.Nonlocal)):
			role = 'DECLARE'
			seen.update(n.names)
		else: role = 'DO'
		roles.append(role)
		definitions.append(names)
		seen.update(names)
	if len(set(roles)) < 3: return
	for i in range(1, len(nodes)):
		previous, current = nodes[i - 1], nodes[i]
		if roles[i - 1] == roles[i] or current.lineno != previous.end_lineno + 1: continue
		guard = current.test if isinstance(current, ast.Assert) else None
		if isinstance(current, ast.If) and not current.orelse and all(isinstance(child, (ast.Return, ast.Raise, ast.Assert)) for child in current.body): guard = current.test
		if guard is not None and definitions[i - 1] & {part.id for part in ast.walk(guard) if isinstance(part, ast.Name)}: continue
		structure_note(current, 2, 'statement-paragraph', 'Review a blank paragraph between ' + roles[i - 1] + ' and ' + roles[i] + ' in Refactor; this AST-role hint does not determine domain purpose or permit reordering')`;
