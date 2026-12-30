import      { verticalCallArgumentCheck        } from "@/engine/languages/typescript/03_detect/calls/arguments.ts"              ;
import      { callStatementCheck               } from "@/engine/languages/typescript/03_detect/calls/statements.ts"             ;
import      { literalArrayRowCheck             } from "@/engine/languages/typescript/03_detect/collections/arrays.ts"           ;
import      {
              objectPropertyCheck            ,
              objectRowCheck                 ,
              registrationCheck
                                               } from "@/engine/languages/typescript/03_detect/collections/objects.ts"          ;
import      { guardStatementCheck              } from "@/engine/languages/typescript/03_detect/control-flow/guards.ts"          ;
import      { bracedIfHeaderCheck              } from "@/engine/languages/typescript/03_detect/control-flow/if-headers.ts"      ;
import      { returnChecks                     } from "@/engine/languages/typescript/03_detect/control-flow/returns.ts"         ;
import      { caseClauseCheck                  } from "@/engine/languages/typescript/03_detect/control-flow/switch-cases.ts"    ;
import      { assignmentCheck                  } from "@/engine/languages/typescript/03_detect/declarations/assignments.ts"     ;
import      { enumMemberCheck                  } from "@/engine/languages/typescript/03_detect/declarations/enum-members.ts"    ;
import      {
              objectBindingCheck             ,
              verticalBindingCheck
                                               } from "@/engine/languages/typescript/03_detect/declarations/object-bindings.ts" ;
import      { stateTupleCheck                  } from "@/engine/languages/typescript/03_detect/declarations/state-tuples.ts"    ;
import      { typeAliasCheck                   } from "@/engine/languages/typescript/03_detect/declarations/type-aliases.ts"    ;
import      {
              declarationCallExpressionCheck ,
              declarationCheck
                                               } from "@/engine/languages/typescript/03_detect/declarations/variables.ts"       ;
import      {
              jsxAttributeCheck              ,
              jsxSpreadCheck                 ,
              jsxHandlerCheck
                                               } from "@/engine/languages/typescript/03_detect/expressions/jsx.ts"              ;
import      { logicalChainCheck                } from "@/engine/languages/typescript/03_detect/expressions/logical-chains.ts"   ;
import      { verticalFunctionParameterCheck   } from "@/engine/languages/typescript/03_detect/functions/parameters.ts"         ;
import      { documentedDataMemberCheck        } from "@/engine/languages/typescript/03_detect/members/documented-fields.ts"    ;
import      {
              classMethodCheck               ,
              methodSignatureCheck
                                               } from "@/engine/languages/typescript/03_detect/members/methods.ts"              ;
import      {
              classMemberCheck               ,
              interfaceMemberCheck           ,
              typeMemberCheck
                                               } from "@/engine/languages/typescript/03_detect/members/properties.ts"           ;
import type { RowKind                          } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"           ;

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
