@epic:vette @flow:review-lanes
Feature: Configure built-in and custom vette review lanes
  Repository owners can select built-in lanes and define additional trusted lanes.

  Rule: Built-in lanes are selected explicitly

    @happy @scenario-BDD-VETTE-007
    Scenario: Run only the selected built-in lanes
      Given the configuration selects "correctness" and "security-data"
      And the configuration does not select "naming"
      When the action resolves its lanes
      Then only "correctness" and "security-data" execute
      And the report records those lane IDs in the selected-lane list

    @happy @scenario-BDD-VETTE-008
    Scenario: Use default lanes when selection is omitted
      Given the configuration does not specify a lane selection
      When the action resolves its lanes
      Then it executes the documented default built-in lane set
      And it records the resolved lane IDs in order

    @edge @scenario-BDD-VETTE-009
    Scenario: Run no lanes when an empty selection is explicit
      Given the configuration explicitly selects an empty lane list
      When the action resolves its lanes
      Then it executes no review lane
      And it produces a report with result "no-lanes-selected"

    @sad @scenario-BDD-VETTE-010
    Scenario: Reject an unknown built-in lane
      Given the configuration names an unavailable lane
      When the action validates its lane selection
      Then it reports a configuration error naming the unknown lane
      And it does not silently substitute another lane

    @sad @scenario-BDD-VETTE-011
    Scenario: Reject duplicate lane IDs
      Given the selected lane list contains the same ID twice
      When the action validates its lane selection
      Then it reports the duplicate ID
      And it does not run an ambiguous lane set

  Rule: Custom lane definitions use the common review contract

    @happy @scenario-BDD-VETTE-012
    Scenario: Execute a selected custom lane
      Given a trusted custom lane defines an ID, label, review prompt, and optional file scope
      And the configuration selects that lane
      When vette runs the lane
      Then the lane receives the common diff and selected source context
      And it returns findings using the common finding schema
      And its findings use the same grounding, reporting, and threshold rules as built-in lanes

    @edge @scenario-BDD-VETTE-013
    Scenario: Activate a custom lane only for included files
      Given a custom lane includes "src/api/**"
      And the pull request changes "src/api/users.ts" and "docs/usage.md"
      When vette resolves the custom lane
      Then the lane is selected because an included file changed
      And the lane receives the changed pull request context

    @edge @scenario-BDD-VETTE-014
    Scenario: Exclude a file that matches both include and exclude patterns
      Given a custom lane includes "src/**"
      And the custom lane excludes "src/generated/**"
      And the pull request changes only "src/generated/client.ts"
      When vette resolves the custom lane
      Then the lane is marked skipped with reason "scope-mismatch"
      And no finding is produced by that lane

    @sad @scenario-BDD-VETTE-015
    Scenario: Reject an invalid custom lane
      Given a custom lane is missing its ID, label, or review prompt
      When the action validates the custom lane
      Then it reports the missing field and lane ID when available
      And it does not execute that lane

    @sad @scenario-BDD-VETTE-016
    Scenario: Reject a custom lane that reuses an existing ID
      Given a custom lane uses the ID of a built-in lane or another custom lane
      When the action validates all lane definitions
      Then it reports the ID collision
      And it does not run the colliding lane set
