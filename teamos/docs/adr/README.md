# Decision records

Each file here records one decision about TeamOS: what we knew, what we chose, and what follows from it. Read them to learn why the repository is the way it is, before changing something that looks odd.

| No.                                                         | Decision                                                                                                         | Status                                                      |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| [0001](0001-build-inside-our-own-copy-of-plane.md)          | Build TeamOS inside our own copy of Plane                                                                        | Accepted                                                    |
| [0002](0002-one-private-repository.md)                      | Keep our copy of Plane in one private repository                                                                 | Accepted                                                    |
| [0003](0003-backend-inside-plane.md)                        | Build the backend as a Django app inside Plane's                                                                 | Accepted                                                    |
| [0004](0004-own-tables-in-plane-database.md)                | Keep the company data in tables of our own in Plane's database                                                   | Accepted                                                    |
| [0005](0005-merge-plane-releases-before-go-live.md)         | Merge Plane's releases after the last phase, before go-live                                                      | Accepted                                                    |
| [0006](0006-shared-with-other-companies.md)                 | Share TeamOS with other companies, each on its own installation                                                  | Accepted                                                    |
| [0007](0007-workspaces-in-god-mode-only.md)                 | Create workspaces in God mode only, so many per installation                                                     | Accepted                                                    |
| [0008](0008-sign-up-by-invitation-sign-in-by-code.md)       | Sign up by invitation only, sign in by a unique code                                                             | Partly superseded by 0019                                   |
| [0009](0009-only-the-instance-admin-edits-the-org-chart.md) | Only the instance admin edits the org chart                                                                      | Accepted                                                    |
| [0010](0010-dashboards-read-plane-live.md)                  | Dashboards are data, and their widgets read Plane's tables live                                                  | Accepted                                                    |
| [0011](0011-kpis-are-dashboards-of-measures.md)             | A KPI is a dashboard of general measures, not widgets of its own                                                 | Accepted                                                    |
| [0012](0012-inbound-webhooks.md)                            | Inbound webhooks take the sender's own JSON, with a secret per hook                                              | Accepted                                                    |
| [0013](0013-one-way-in-for-outside-sources.md)              | Inbound webhooks are the one way in for outside sources, pushed or pulled                                        | Accepted                                                    |
| [0014](0014-retention.md)                                   | Retention: a setting per kind of row, removed by a daily cut, the audit trail kept unless an admin says          | Accepted                                                    |
| [0015](0015-company-answers-on-create-workspace.md)         | The company's time zone, industry and working week are asked on God mode's Create workspace form                 | Accepted                                                    |
| [0016](0016-workspace-settings-are-the-super-users.md)      | Workspace settings, but Members, are the super user's; invitations are the admins'                               | Accepted                                                    |
| [0017](0017-a-manager-chosen-by-hand.md)                    | A manager can be chosen by hand, anyone on a higher level                                                        | Accepted                                                    |
| [0018](0018-god-mode-setup-checks-the-address-first.md)     | God mode's setup checks the address first, with an emailed code                                                  | Code replaced by [0023](0023-super-admin-from-plane-env.md) |
| [0019](0019-passwords-in-the-web-app-too.md)                | Passwords in the web app too, beside the emailed code                                                            | Accepted                                                    |
| [0020](0020-workspace-admins-place-people.md)               | Workspace admins place people: role, reporting role and manager                                                  | Accepted                                                    |
| [0021](0021-members-read-and-change-a-status.md)            | Members read projects, cycles and work items, and change a work item's status                                    | Superseded by 0026                                          |
| [0022](0022-invitation-link-is-a-token.md)                  | The invitation link is a token, and sets up the account without a code or name                                   | Accepted                                                    |
| [0024](0024-names-come-from-the-org-chart.md)               | A person's name comes from the org chart                                                                         | Accepted                                                    |
| [0023](0023-super-admin-from-plane-env.md)                  | The super admin is made from plane.env, and only they invite another instance admin                              | Accepted                                                    |
| [0025](0025-email-through-microsoft-graph.md)               | Email can go through Microsoft 365 with Microsoft Graph, beside SMTP                                             | Accepted                                                    |
| [0026](0026-members-follow-the-org-chart.md)                | Members create and change work as the org chart allows, in every workspace                                       | Accepted                                                    |
| [0028](0028-two-factor-sign-in.md)                          | Two-factor sign-in with an authenticator app, held in the one function that makes sessions                       | Accepted                                                    |
| [0029](0029-linear-import.md)                               | A Linear team is imported as one project, from the project's settings or by a command, and can be imported again | Accepted                                                    |

## Adding one

1. Copy the template below into a new file with the next number and a few words of the title: `0007-short-title.md`.
2. Write it in plain words, and keep it short: a page at most.
3. Add it to the table above, and open a pull request.

A record is never rewritten once it is accepted. When a decision changes, write a new record, and set the old one's status to "Superseded by 00NN".

Status is one of: **Proposed** (written, not yet agreed), **Accepted**, **Superseded by 00NN**.

## Template

```markdown
# 00NN. Title: the decision, in a few words

- Status: Proposed
- Date: YYYY-MM-DD

## Context

What we knew when we decided, and what forced a choice.

## Options

- Option one
- Option two

## Decision

What we chose, stated as a rule someone can follow.

## Consequences

What gets easier, what gets harder, and what we now have to do.
```
