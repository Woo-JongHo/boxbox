import ast, io, json, re, sys, token, tokenize, warnings

warnings.simplefilter('ignore', SyntaxWarning)
warnings.simplefilter('ignore', DeprecationWarning)

s = sys.stdin.buffer.read().decode('utf-8')

try:
	tree = ast.parse(s)
except SyntaxError:
	print(json.dumps({'version': 1, 'status': 'syntax-invalid'}))

	sys.exit(0)
except ValueError:
	if '\x00' not in s: raise

	print(json.dumps({'version': 1, 'status': 'syntax-invalid'}))

	sys.exit(0)

parts = s.split('\n')
lines = [part + '\n' for part in parts[:-1]]
if parts[-1] or not lines: lines.append(parts[-1])

offsets = [0]
for line in lines: offsets.append(offsets[-1] + len(line.encode('utf-16-le')) // 2)

def cp(row, col):
	if row == len(lines) + 1 and col == 0: return offsets[-1]
	if row < 1 or row > len(lines) or col < 0 or col > len(lines[row - 1]): raise ValueError('token coordinate')

	return offsets[row - 1] + len(lines[row - 1][:col].encode('utf-16-le')) // 2

def byte(row, col):
	if row < 1 or row > len(lines) or col < 0: raise ValueError('node coordinate')

	b = lines[row - 1].encode('utf-8')
	if col > len(b): raise ValueError('node byte coordinate')

	return offsets[row - 1] + len(b[:col].decode('utf-8').encode('utf-16-le')) // 2

def loc(n): return [byte(n.lineno, n.col_offset), byte(n.end_lineno, n.end_col_offset)]

tokens      = []
formatted   = []
line_tokens = {}

starts = {getattr(token, name, None) for name in ('FSTRING_START', 'TSTRING_START')}
ends   = {getattr(token, name, None) for name in ('FSTRING_END', 'TSTRING_END')}

depth = 0
start = None

for t in tokenize.generate_tokens(io.StringIO(s).readline):
	if t.type in (tokenize.NEWLINE, tokenize.NL, tokenize.DEDENT, tokenize.ENDMARKER, tokenize.INDENT): continue

	a, b = cp(*t.start), cp(*t.end)
	if b > a: tokens.append([t.type, a, b])
	if t.type != tokenize.COMMENT and t.start[0] == t.end[0]:
		line_tokens.setdefault(t.start[0], []).append((t.type, t.string, a, b))

	if t.type in starts:
		if depth == 0: start = a

		depth += 1
	elif t.type in ends:
		depth -= 1
		if depth < 0: raise ValueError('unbalanced formatted string')
		if depth == 0: formatted.append([start, b])
	elif t.type == token.STRING and depth == 0:
		prefix = re.match(r'(?i)^[a-z]*', t.string).group().lower()
		if 'f' in prefix or 't' in prefix: formatted.append([a, b])

if depth: raise ValueError('incomplete formatted string')

rows   = []
owners = []
nextid = 0

def newowner(n, field, kind):
	global nextid

	result = nextid; nextid += 1

	owners.append([result, type(n).__name__, field, kind])

	return result

def add(n, owner, kind):
	if not hasattr(n, 'lineno') or not hasattr(n, 'end_lineno'): return
	if n.lineno != n.end_lineno: return

	a, b = loc(n)

	rows.append([n.lineno - 1, owner, kind, a, b])

def initialization_slots(n):
	if n.lineno != n.end_lineno: return None
	if isinstance(n, ast.Assign):
		if len(n.targets) != 1 or not isinstance(n.targets[0], ast.Name): return None
		target     = n.targets[0]
		target_end = loc(target)[1]
		style      = 'plain'
	elif isinstance(n, ast.AnnAssign):
		if not isinstance(n.target, ast.Name) or n.value is None or n.simple != 1: return None
		def reference(a):
			return isinstance(a, ast.Name) or isinstance(a, ast.Attribute) and reference(a.value)
		def annotation(a):
			if reference(a)                                             : return True
			if isinstance(a, ast.Subscript)                             : return annotation(a.value) and annotation(a.slice)
			if isinstance(a, ast.Tuple)                                 : return bool(a.elts) and all(annotation(e) for e in a.elts)
			if isinstance(a, ast.BinOp) and isinstance(a.op, ast.BitOr) : return annotation(a.left) and annotation(a.right)
			return isinstance(a, ast.Constant) and (isinstance(a.value, str) or a.value is None)
		if not annotation(n.annotation): return None
		target     = n.target
		target_end = loc(n.annotation)[1]
		style      = 'annotated'
	else: return None

	value = n.value
	zero_call = (
		isinstance(value, ast.Call)
		and isinstance(value.func, ast.Name)
		and not value.args
		and not value.keywords
	)
	def reference(v):
		return isinstance(v, ast.Name) or isinstance(v, ast.Attribute) and reference(v.value)
	def scalar(v):
		if isinstance(v, ast.Constant): return True
		if reference(v): return True
		return isinstance(v, ast.UnaryOp) and isinstance(v.op, (ast.UAdd, ast.USub)) and isinstance(v.operand, ast.Constant)
	flat_dict = (
		isinstance(value, ast.Dict)
		and bool(value.keys)
		and all(
			isinstance(k, ast.Constant)
			and isinstance(k.value, str)
			and scalar(v)
			for k, v in zip(value.keys, value.values)
		)
	)
	if not (zero_call or flat_dict): return None

	statement_start, statement_end = loc(n)
	target_start = statement_start
	value_start, value_end = loc(value)
	if loc(target)[0] != target_start or value_end != statement_end: return None
	if any(t[2] >= statement_end for t in line_tokens.get(n.lineno, [])): return None
	items = [t for t in line_tokens.get(n.lineno, []) if target_start <= t[2] and t[3] <= value_start]
	equals = [t for t in items if t[:2] == (token.OP, '=')]
	if len(equals) != 1: return None

	equal = equals[0]
	if any(target_end <= t[2] and t[3] <= equal[2] for t in items): return None
	return ['initialization', style, target_start, target_end, equal[2], equal[3], value_start, value_end]

def is_from_import(n):
	return isinstance(n, ast.ImportFrom)

def from_import_cells(items):
	if items[0][:2] != (token.NAME, 'from'): return None
	if any(t[0] == token.OP and t[1] in ('(', ')') for t in items): return None

	middle = next((i for i, t in enumerate(items) if t[:2] == (token.NAME, 'import')), -1)
	if middle < 2 or middle + 1 >= len(items): return None

	return [('from', 0, 0), ('module', 1, middle - 1), ('import', middle, middle), ('names', middle + 1, len(items) - 1)]

def is_return_guard(n):
	return isinstance(n, ast.If) and any(isinstance(entry, ast.Return) for entry in n.body)

def return_guard_cells(n, items):
	if items[0][:2] != (token.NAME, 'if') or n.orelse or len(n.body) != 1: return None

	statement = n.body[0]
	if not isinstance(statement, ast.Return) or statement.value is None: return None

	start = loc(statement)[0]
	middle = next((i for i, t in enumerate(items) if t[2] == start and t[:2] == (token.NAME, 'return')), -1)
	if middle < 3 or middle + 1 >= len(items) or items[middle - 1][:2] != (token.OP, ':'): return None

	return [('if', 0, 0), ('condition', 1, middle - 2), ('colon', middle - 1, middle - 1), ('return', middle, middle), ('value', middle + 1, len(items) - 1)]

layout_assignments = []
layout_suggestions = []
semicolon_lines    = set()

def layout_statement(n, owner):
	if not isinstance(n, (ast.Assign, ast.AnnAssign, ast.AugAssign)): return

	a, b = loc(n)
	slots = None
	reason = 'Python assignment target or statement form is outside outer alignment coverage'
	if n.lineno != n.end_lineno:
		reason = 'Python assignment spans physical lines; retain it or review its structure in Refactor'
	elif isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name):
		target = n.targets[0]
		ta, tb = loc(target)
		va, vb = loc(n.value)
		items      = line_tokens.get(n.lineno, [])
		equals     = [t for t in items if tb <= t[2] and t[3] <= va and t[:2] == (token.OP, '=')]
		whole_line = not any(t[2] < a or t[3] > b for t in items)
		if len(equals) == 1 and whole_line and ta == a and vb == b:
			equal  = equals[0]
			slots  = [ta, tb, equal[2], equal[3], va, vb]
			reason = ''
		else:
			reason = ('Python assignment shares a physical line with another statement; split it in Refactor'
				if not whole_line else 'Python assignment has unsupported surrounding delimiters; retain it unchanged')

	layout_assignments.append([n.lineno - 1, n.end_lineno - 1, owner, a, b, reason, slots])

def layout_suite(nodes):
	by_line = {}
	for n in nodes:
		if isinstance(n, ast.stmt) and hasattr(n, 'lineno'):
			by_line.setdefault(n.lineno, []).append(n)
	for line, siblings in by_line.items():
		if len(siblings) < 2 or line in semicolon_lines: continue
		if not any(t[:2] == (token.OP, ';') for t in line_tokens.get(line, [])): continue

		semicolon_lines.add(line)
		layout_suggestions.append([line - 1, line - 1, len(siblings), 'semicolon-statements', 'Split semicolon-separated statements into ordered physical rows in Refactor; Align preserves their tokens and lines'])

def layout_call(n):
	if not isinstance(n, ast.Call): return
	keywords = sum(k.arg is not None for k in n.keywords)
	count = len(n.args) + len(n.keywords)
	if n.lineno != n.end_lineno:
		if keywords >= 2 and count >= 3:
			fields = [(item.lineno, item.col_offset, item.end_lineno, item) for item in [*n.args, *n.keywords]]
			structure_packed(fields, 'compact-keyword-call', 'Put this call owner\'s packed arguments on individual rows in Refactor; preserve argument order, evaluation, unpacking, comments and final comma presence')
		return
	if keywords < 2 or not (count >= 3 or len(lines[n.lineno - 1].rstrip('\r\n')) > 120): return

	layout_suggestions.append([n.lineno - 1, n.end_lineno - 1, count, 'compact-keyword-call', 'Consider one argument per row and local keyword columns in Refactor; preserve argument order, unpacking, comments and final comma presence'])

structure_seen   = set()
structure_width  = 120
expression_width = 80

def structure_note(n, count, kind, reason, row=None):
	first = n.lineno if row is None else row
	end   = first if row is not None or kind in ('one-line-suite', 'statement-paragraph') else n.end_lineno
	key   = (first, end, kind)
	if key in structure_seen: return

	structure_seen.add(key)
	layout_suggestions.append([first - 1, end - 1, max(2, count), kind, reason])

def structure_packed(fields, kind, reason):
	by_line = {}
	previous = None

	for field in sorted(fields, key=lambda item: item[:2]):
		if previous is not None and previous[2] == field[0]:
			by_line.setdefault(field[0], [previous]).append(field)
		previous = field

	for line, packed in by_line.items():
		structure_note(packed[0][3], len(packed), kind, reason, row=line)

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

def structure_list(n):
	if isinstance(n, ast.List):
		value = n
		if n.lineno != n.end_lineno and len(n.elts) >= 3:
			fields = [(item.lineno, item.col_offset, item.end_lineno, item) for item in n.elts]
			structure_packed(fields, 'compact-list', 'Put this list owner\'s packed elements on individual rows in Refactor; preserve nesting, evaluation order, unpacking, comments and final comma presence')
		width = structure_length(n)
	elif isinstance(n, (ast.Assign, ast.AnnAssign, ast.Return)):
		value = n.value
		if n.lineno != n.end_lineno: return
		indent = re.match(r'^[ \t]*', lines[n.lineno - 1]).group()
		width = len(indent.expandtabs(4)) + structure_length(n)
	else: return
	if not isinstance(value, ast.List) or value.lineno != value.end_lineno or len(value.elts) < 2: return
	complex_cells = (ast.Call, ast.BinOp, ast.BoolOp, ast.Compare, ast.IfExp)
	if len(value.elts) == 2 and not all(isinstance(item, complex_cells) for item in value.elts): return
	if width > expression_width:
		structure_note(value, len(value.elts), 'long-list', 'Review one list element per row in Refactor; preserve element order, evaluation, comments and final comma presence. A complex pair is advisory, not a two-row write exception', row=value.lineno)

def structure_node(n):
	structure_list(n)
	if isinstance(n, (ast.If, ast.For, ast.AsyncFor, ast.While, ast.With, ast.AsyncWith, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.ExceptHandler, ast.Try, getattr(ast, 'TryStar', ast.Try))):
		body = n.body
		valued_return_guard = isinstance(n, ast.If) and not n.orelse and len(body) == 1 and isinstance(body[0], ast.Return) and body[0].value is not None
		if body and body[0].lineno == n.lineno and not valued_return_guard:
			structure_note(n, len(body) + 1, 'one-line-suite', 'Put the compound header and its body on separate physical rows in Refactor; retain decorators, branch ownership and execution order')
		for field, keyword in (('orelse', 'else'), ('finalbody', 'finally')):
			clause = getattr(n, field, [])
			if not clause: continue
			first  = clause[0]
			items  = line_tokens.get(first.lineno, [])
			before = [t for t in items if t[3] <= loc(first)[0]]
			if before and before[0][:2] == (token.NAME, keyword) and before[-1][:2] == (token.OP, ':'):
				structure_note(first, len(clause) + 1, 'one-line-suite', 'Put the ' + keyword + ' header and its body on separate physical rows in Refactor; retain branch ownership and execution order')
	if isinstance(n, getattr(ast, 'match_case', ())):
		first  = n.body[0]
		items  = line_tokens.get(first.lineno, [])
		before = [t for t in items if t[3] <= loc(first)[0]]
		if before and before[0][:2] == (token.NAME, 'case') and before[-1][:2] == (token.OP, ':'):
			structure_note(first, len(n.body) + 1, 'one-line-suite', 'Put the case header and its body on separate physical rows in Refactor; retain pattern captures, guards and case order')
	if isinstance(n, ast.Dict) and len(n.values) >= 3:
		fields = []
		for key, value in zip(n.keys, n.values):
			first = key if key is not None else value
			fields.append((first.lineno, first.col_offset, value.end_lineno, first))
		structure_packed(fields, 'compact-dictionary', 'Put comparable dictionary entries on individual rows and inspect local key/colon columns in Refactor; preserve key order, unpacking and final comma presence')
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
	seen        = set()
	roles       = []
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
	if len(set(roles)) < 2: return
	boundaries = []
	for i in range(1, len(nodes)):
		previous, current = nodes[i - 1], nodes[i]
		if roles[i - 1] == roles[i] or current.lineno != previous.end_lineno + 1: continue
		guard = current.test if isinstance(current, ast.Assert) else None
		if isinstance(current, ast.If) and not current.orelse and all(isinstance(child, (ast.Return, ast.Raise, ast.Assert)) for child in current.body): guard = current.test
		if guard is not None and definitions[i - 1] & {part.id for part in ast.walk(guard) if isinstance(part, ast.Name)}: continue
		boundaries.append(i)
	if len(set(roles)) == 2 and len(boundaries) < 2: return
	for i in boundaries:
		current = nodes[i]
		structure_note(current, 2, 'statement-paragraph', 'Review a blank paragraph between ' + roles[i - 1] + ' and ' + roles[i] + ' in Refactor; this AST-role hint does not determine domain purpose or permit reordering')

def special_slots(n, kind):
	if n.lineno != n.end_lineno: return None

	a, b = loc(n)
	items = [t for t in line_tokens.get(n.lineno, []) if a <= t[2] and t[3] <= b]
	if not items: return None

	cells = from_import_cells(items) if kind == 'import-from' else return_guard_cells(n, items)
	if cells is None: return None

	return [[axis, items[first][2], items[last][3]] for axis, first, last in cells]

def add_special(n, owner, kind):
	a     = byte(n.lineno, n.col_offset)
	b     = cp(n.lineno, len(lines[n.lineno - 1].rstrip('\r\n')))
	slots = special_slots(n, kind)
	if slots: b = slots[-1][2]

	rows.append([n.lineno - 1, owner, kind, a, b, slots])

def visit(n):
	global nextid
	layout_call(n)
	structure_node(n)

	for field, value in ast.iter_fields(n):
		if isinstance(value, list):
			if   field in ('body', 'orelse', 'finalbody')                 : kind = 'statement'
			elif isinstance(n, (ast.List, ast.Tuple)) and field == 'elts' : kind = 'bundle'
			elif isinstance(n, ast.Call) and field == 'keywords'          : kind = 'keyword'
			elif isinstance(n, ast.Call) and field == 'args'              : kind = 'positional'
			else: kind = None

			owner      = newowner(n, field, kind) if kind else None
			positional = newowner(n, field, 'positional') if kind == 'bundle' else owner
			special    = {}
			if kind == 'statement': layout_suite(value)
			if kind == 'statement': structure_paragraphs(n, value)

			for child in value:
				if kind == 'statement':
					layout_statement(child, owner)
					candidate = None
					if is_from_import(child): candidate = 'import-from'
					elif is_return_guard(child): candidate = 'return-guard'

					if candidate:
						if candidate not in special: special[candidate] = newowner(n, field, candidate)

						add_special(child, special[candidate], candidate)

				if isinstance(child, (ast.Assign, ast.AnnAssign)) and field in ('body', 'orelse', 'finalbody'):
					add(child, owner, 'statement')
					slots = initialization_slots(child)
					if slots: rows[-1].append(slots)
				elif isinstance(child, (ast.Import, ast.ImportFrom)) and field in ('body', 'orelse', 'finalbody'):
					a = byte(child.lineno, child.col_offset)
					b = cp(child.lineno, len(lines[child.lineno - 1].rstrip('\r\n')))

					rows.append([child.lineno - 1, owner, 'statement', a, b])
				elif isinstance(child, (ast.List, ast.Tuple)) and isinstance(n, (ast.List, ast.Tuple)) and field == 'elts':
					add(child, owner, 'bundle')
				elif isinstance(n, (ast.List, ast.Tuple)) and field == 'elts':
					add(child, positional, 'positional')
				elif isinstance(n, ast.Call) and field == 'args':
					add(child, owner, 'positional')
				elif isinstance(child, ast.keyword) and isinstance(n, ast.Call) and field == 'keywords' and child.arg is not None:
					add(child, owner, 'keyword')

		if isinstance(value, ast.AST): visit(value)
		elif isinstance(value, list):
			for child in value:
				if isinstance(child, ast.AST): visit(child)

	if isinstance(n, ast.arguments):
		owner = newowner(n, 'parameters', 'parameter')

		for child in n.posonlyargs + n.args + n.kwonlyargs: add(child, owner, 'parameter')

	if isinstance(n, ast.Dict):
		owner = newowner(n, 'entries', 'dictionary')

		for k, v in zip(n.keys, n.values):
			if k is not None and k.lineno == k.end_lineno == v.lineno == v.end_lineno:
				a, b = loc(k)[0], loc(v)[1]

				rows.append([k.lineno - 1, owner, 'dictionary', a, b])

visit(tree)

print(json.dumps({
	'version'       : 1                              ,
	'status'        : 'ok'                           ,
	'sourceLength'  : len(s.encode('utf-16-le')) // 2,
	'pythonVersion' : list(sys.version_info[:3])     ,
	'owners'        : owners                         ,
	'rows'          : rows                           ,
	'assignments'   : layout_assignments             ,
	'suggestions'   : layout_suggestions             ,
	'tokens'        : tokens                         ,
	'formatted'     : formatted
}, separators=(',', ':')))