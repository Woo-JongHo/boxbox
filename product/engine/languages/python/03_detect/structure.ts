/** Read-only shape vocabulary; these findings never enter an alignment approval key. */
export const PYTHON_STRUCTURE_KINDS = [
	"one-line-suite"       ,
	"compact-dictionary"   ,
	"compact-list"         ,
	"long-positional-call" ,
	"long-call-chain"      ,
	"long-return-tuple"    ,
	"long-list"            ,
	"long-expression"      ,
	"long-condition"       ,
	"statement-paragraph"  ,
] as const;

export const UNSUPPORTED_IMPORT       = "Python import layout is not supported"                                                            ;
export const UNSUPPORTED_FROM_IMPORT  = "Python from-import layout is unsupported outside a bounded whole-line row run"                    ;
export const UNSUPPORTED_RETURN_GUARD = "Python return-guard layout is unsupported outside single-line sibling if/return rows with values" ;
