import      { verticalCallArgumentCheck        } from "@/engine/languages/typescript/calls/arguments.ts"              ;
import      { callStatementCheck               } from "@/engine/languages/typescript/calls/statements.ts"             ;
import      { literalArrayRowCheck             } from "@/engine/languages/typescript/collections/arrays.ts"           ;
import      {
              objectPropertyCheck            ,
              objectRowCheck                 ,
              registrationCheck
                                               } from "@/engine/languages/typescript/collections/objects.ts"          ;
import      { guardStatementCheck              } from "@/engine/languages/typescript/control-flow/guards.ts"          ;
import      { bracedIfHeaderCheck              } from "@/engine/languages/typescript/control-flow/if-headers.ts"      ;
import      { returnChecks                     } from "@/engine/languages/typescript/control-flow/returns.ts"         ;
import      { caseClauseCheck                  } from "@/engine/languages/typescript/control-flow/switch-cases.ts"    ;
import      { assignmentCheck                  } from "@/engine/languages/typescript/declarations/assignments.ts"     ;
import      { enumMemberCheck                  } from "@/engine/languages/typescript/declarations/enum-members.ts"    ;
import      {
              objectBindingCheck             ,
              verticalBindingCheck
                                               } from "@/engine/languages/typescript/declarations/object-bindings.ts" ;
import      { stateTupleCheck                  } from "@/engine/languages/typescript/declarations/state-tuples.ts"    ;
import      { typeAliasCheck                   } from "@/engine/languages/typescript/declarations/type-aliases.ts"    ;
import      {
              declarationCallExpressionCheck ,
              declarationCheck
                                               } from "@/engine/languages/typescript/declarations/variables.ts"       ;
import      {
              jsxAttributeCheck              ,
              jsxSpreadCheck                 ,
              jsxHandlerCheck
                                               } from "@/engine/languages/typescript/expressions/jsx.ts"              ;
import      { logicalChainCheck                } from "@/engine/languages/typescript/expressions/logical-chains.ts"   ;
import      { verticalFunctionParameterCheck   } from "@/engine/languages/typescript/functions/parameters.ts"         ;
import      { documentedDataMemberCheck        } from "@/engine/languages/typescript/members/documented-fields.ts"    ;
import      {
              classMethodCheck               ,
              methodSignatureCheck
                                               } from "@/engine/languages/typescript/members/methods.ts"              ;
import      {
              classMemberCheck               ,
              interfaceMemberCheck           ,
              typeMemberCheck
                                               } from "@/engine/languages/typescript/members/properties.ts"           ;
import type { RowKind                          } from "@/engine/languages/typescript/core/13_grid-kinds.ts"           ;

/** Order is significant when multiple checks can claim the same rows. */
export const ROW_KINDS: readonly RowKind[] = [
	jsxAttributeCheck,
	jsxSpreadCheck,
	jsxHandlerCheck,
	logicalChainCheck,
	verticalCallArgumentCheck,
	verticalFunctionParameterCheck,
	declarationCallExpressionCheck,
	stateTupleCheck,
	objectBindingCheck,
	verticalBindingCheck,
	declarationCheck,
	typeAliasCheck,
	typeMemberCheck,
	methodSignatureCheck,
	documentedDataMemberCheck,
	interfaceMemberCheck,
	classMethodCheck,
	classMemberCheck,
	assignmentCheck,
	callStatementCheck,
	bracedIfHeaderCheck,
	...returnChecks,
	guardStatementCheck,
	enumMemberCheck,
	caseClauseCheck,
	literalArrayRowCheck,
	objectRowCheck,
	objectPropertyCheck,
	registrationCheck,
];
