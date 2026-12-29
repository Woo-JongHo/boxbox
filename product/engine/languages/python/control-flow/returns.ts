/** Early return candidates and their cell boundaries in the shared CPython analysis. */
export const PYTHON_RETURN_CHECK = String.raw`def is_return_guard(n):
	return isinstance(n, ast.If) and any(isinstance(entry, ast.Return) for entry in n.body)

def return_guard_cells(n, items):
	if items[0][:2] != (token.NAME, 'if') or n.orelse or len(n.body) != 1: return None

	statement = n.body[0]
	if not isinstance(statement, ast.Return) or statement.value is None: return None

	start = loc(statement)[0]
	middle = next((i for i, t in enumerate(items) if t[2] == start and t[:2] == (token.NAME, 'return')), -1)
	if middle < 3 or middle + 1 >= len(items) or items[middle - 1][:2] != (token.OP, ':'): return None

	return [('if', 0, 0), ('condition', 1, middle - 2), ('colon', middle - 1, middle - 1), ('return', middle, middle), ('value', middle + 1, len(items) - 1)]`;

export const UNSUPPORTED_RETURN_GUARD = "Python return-guard layout is unsupported outside single-line sibling if/return rows with values";
