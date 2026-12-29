/** Import candidates and their cell boundaries in the shared CPython analysis. */
export const PYTHON_IMPORT_CHECK = String.raw`def is_from_import(n):
	return isinstance(n, ast.ImportFrom)

def from_import_cells(items):
	if items[0][:2] != (token.NAME, 'from'): return None
	if any(t[0] == token.OP and t[1] in ('(', ')') for t in items): return None

	middle = next((i for i, t in enumerate(items) if t[:2] == (token.NAME, 'import')), -1)
	if middle < 2 or middle + 1 >= len(items): return None

	return [('from', 0, 0), ('module', 1, middle - 1), ('import', middle, middle), ('names', middle + 1, len(items) - 1)]`;

export const UNSUPPORTED_IMPORT      = "Python import layout is not supported"                                         ;
export const UNSUPPORTED_FROM_IMPORT = "Python from-import layout is unsupported outside a bounded whole-line row run" ;
