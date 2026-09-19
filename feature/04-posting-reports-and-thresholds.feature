@epic:vette @flow:publishing
Feature: Publish configurable vette results
  Repository owners can decide which verified findings are posted and how the action result is evaluated.

  Rule: Posting policies receive verified findings and return bounded decisions

    @happy @scenario-BDD-VETTE-024
    Scenario: Post a verified finding allowed by the policy function
      Given a trusted posting policy function is registered
      And vette has a verified blocker with changed-file evidence
      When vette calls the policy function with the finding and GitHub context
      And the function returns "post-review-comment"
      Then vette posts that finding as a review comment
      And the report records the policy decision

    @happy @scenario-BDD-VETTE-025
    Scenario: Suppress a finding rejected by the policy function
      Given the posting policy function returns "suppress" with reason "suggestions are internal"
      When vette evaluates a verified suggestion
      Then vette does not post that suggestion
      And the report records the suppression reason

    @security @edge @scenario-BDD-VETTE-026
    Scenario: Prevent a posting policy from bypassing verification
      Given a posting policy requests posting for an unverified finding
      When vette evaluates the posting decision
      Then vette suppresses the finding
      And the policy cannot mark it verified or call GitHub directly

    @edge @scenario-BDD-VETTE-027
    Scenario: Update the existing report for a repeated head SHA
      Given vette previously posted a report marked with the pull request head SHA
      When vette reviews the same head SHA again
      Then it updates the existing marked report
      And it does not create a duplicate report for that head SHA

    @sad @scenario-BDD-VETTE-028
    Scenario: Preserve analysis when posting permission is missing
      Given analysis succeeds
      And the token lacks the permission required by the selected posting destination
      When vette attempts to publish the result
      Then it preserves the findings JSON and Markdown reports
      And it records a redacted posting-permission diagnostic
      And it does not fail analysis solely because posting was unavailable

  Rule: Fork trust policy limits credentials and writes

    @security @edge @scenario-BDD-VETTE-029
    Scenario: Apply the configured fork policy
      Given the pull request originates from an untrusted fork
      When the action starts
      Then it does not pass repository secrets to pull request code or head configuration
      And it applies the configured fork mode of "skip", "read-only", or "trusted-service"
      And the report records the selected fork mode

    @security @edge @scenario-BDD-VETTE-030
    Scenario: Suppress writes for an event without trusted authorization
      Given the event does not have trusted write authorization
      And the posting policy requests a GitHub write
      When vette publishes results
      Then it suppresses the write
      And it preserves the analysis in permitted local outputs

  Rule: Reports describe the complete run

    @happy @scenario-BDD-VETTE-031
    Scenario: Generate the configured report outputs
      Given one or more lanes have executed
      And JSON, Markdown, artifact, and step-summary outputs are enabled
      When the action completes
      Then it writes findings JSON and Markdown reports
      And it uploads the reports as an artifact
      And it writes the GitHub step summary
      And every report contains the schema version, selected lanes, source provenance, posting decisions, threshold configuration, and final result

    @edge @scenario-BDD-VETTE-032
    Scenario: Preserve partial results after a lane failure
      Given two lanes complete and one lane fails
      When the run finishes
      Then the report includes both completed results and the failed lane diagnostic
      And the final action result follows the configured execution-error policy

  Rule: Thresholds determine the final action result

    @happy @scenario-BDD-VETTE-033
    Scenario: Pass below the blocker threshold
      Given findings have the severity order blocker, concern, suggestion
      And the action is configured with "fail-on: blocker"
      And all verified findings are concerns or suggestions
      When vette evaluates the run
      Then the action exits successfully
      And the report still includes all verified findings

    @sad @scenario-BDD-VETTE-034
    Scenario: Fail at the blocker threshold
      Given the action is configured with "fail-on: blocker"
      And vette verifies one blocker finding
      When vette evaluates the run
      Then the action exits unsuccessfully
      And the report names the blocker and the threshold that caused failure

    @edge @scenario-BDD-VETTE-035
    Scenario: Apply lane and aggregate thresholds
      Given a custom lane fails its lane threshold
      And the aggregate result remains below the global threshold
      When vette evaluates all lane results
      Then the lane result is marked failed
      And the final action result follows the configured threshold precedence
      And the report identifies both the lane threshold and aggregate threshold outcomes
