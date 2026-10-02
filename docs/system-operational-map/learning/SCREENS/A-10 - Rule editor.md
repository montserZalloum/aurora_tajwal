# A-10 - Rule editor

## What is this screen?

three-layer builder — Layer 1 targeting, Layer 2 priority/scope, Layer 3 template+parameters

## Why would I open it?

Author conditions and outputs in a draft rule set.

## What must exist before I use it?

Draft set selected from A-9.

## What do I do here?

Edit and save rules.

## What changes after I use it?

Draft can be checked, dry-run and activated.

## What normally comes before?

[[A-9 - Rule-set versions]]

## What normally comes after?

[[A-12 - Configuration completeness]], [[A-9 - Rule-set versions]]

## Common confusion

Editing a draft does not activate it.

## Related concepts

[[Active Rule Set]], [[Classification]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § A-10; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/admin/rule-editor?set=&rule=&param=` · `app/src/pages/admin/A10RuleEditor.tsx` + siblings `app/src/pages/admin/rule-editor/{ConditionBuilder,ParamsForm,paramSchema,targeting,vocab}`.
