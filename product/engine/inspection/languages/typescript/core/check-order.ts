import      { verticalCallArgumentCheck        } from "@/engine/inspection/languages/typescript/calls/arguments.ts"              ;
import      { callStatementCheck               } from "@/engine/inspection/languages/typescript/calls/statements.ts"             ;
import      { literalArrayRowCheck             } from "@/engine/inspection/languages/typescript/collections/arrays.ts"           ;
import      {
              objectPropertyCheck            ,
              objectRowCheck                 ,
              registrationCheck
                                               } from "@/engine/inspection/languages/typescript/collections/objects.ts"          ;
import      { guardStatementCheck              } from "@/engine/inspection/languages/typescript/control-flow/guards.ts"          ;
import      { bracedIfHeaderCheck              } from "@/engine/inspection/languages/typescript/control-flow/if-headers.ts"      ;
import      { returnChecks                     } from "@/engine/inspection/languages/typescript/control-flow/returns.ts"         ;
import      { caseClauseCheck                  } from "@/engine/inspection/languages/typescript/control-flow/switch-cases.ts"    ;
import      { assignmentCheck                  } from "@/engine/inspection/languages/typescript/declarations/assignments.ts"     ;
import      { enumMemberCheck                  } from "@/engine/inspection/languages/typescript/declarations/enum-members.ts"    ;
import      {
              objectBindingCheck             ,
              verticalBindingCheck
                                               } from "@/engine/inspection/languages/typescript/declarations/object-bindings.ts" ;
import      { stateTupleCheck                  } from "@/engine/inspection/languages/typescript/declarations/state-tuples.ts"    ;
import      { typeAliasCheck                   } from "@/engine/inspection/languages/typescript/declarations/type-aliases.ts"    ;
import      {
              declarationCallExpressionCheck ,
              declarationCheck
                                               } from "@/engine/inspection/languages/typescript/declarations/variables.ts"       ;
import      {
              jsxAttributeCheck              ,
              jsxSpreadCheck                 ,
              jsxHandlerCheck
                                               } from "@/engine/inspection/languages/typescript/expressions/jsx.ts"              ;
import      { logicalChainCheck                } from "@/engine/inspection/languages/typescript/expressions/logical-chains.ts"   ;
import      { verticalFunctionParameterCheck   } from "@/engine/inspection/languages/typescript/functions/parameters.ts"         ;
import      { documentedDataMemberCheck        } from "@/engine/inspection/languages/typescript/members/documented-fields.ts"    ;
import      {
              classMethodCheck               ,
              methodSignatureCheck
                                               } from "@/engine/inspection/languages/typescript/members/methods.ts"              ;
import      {
              classMemberCheck               ,
              interfaceMemberCheck           ,
              typeMemberCheck
                                               } from "@/engine/inspection/languages/typescript/members/properties.ts"           ;
import type { RowKind                          } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"           ;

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
