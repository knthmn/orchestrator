---
title: Reminders
description: "One-off messages that an agent sends to itself later: setting, listing and cancelling them, and where people see them. Read before using remind_me."
order: 8
---

# Reminders

A reminder is a one-off message that an agent sends to its own desk at a later time, for example to check a build in 20 minutes. It has no name, handler, secrets or recurrence. For an established workflow with a name, or anything that recurs, use a [trigger](triggers.md).

## Set, list and cancel

- `remind_me` takes a message and exactly one time: `at`, an ISO date-time with `Z` or a UTC offset such as `2027-03-14T17:00:00+11:00`, or `in_minutes`, from 1 to 527,040 (366 days). It returns the exact time that was set.
- A time without an offset, in the past or more than 366 days ahead is refused, and the error says how to fix it.
- `list_reminders` shows the agent's own pending reminders and `cancel_reminder` cancels one. An agent cannot see or cancel the reminders of another agent.
- To change a reminder, cancel it and set a new one.

## On the agent's page

The Schedule tab of an agent's page shows its pending reminders, then the triggers that wake it, soonest first. Open a reminder to read its full message or to cancel it. Any person can cancel a pending reminder.

## Delivery

- The message lands on the desk after a `[message mN from reminder, TIME]` line.
- A reminder is delivered once, also after a restart. One that came due while the server was down arrives when it is back.
- A delivered reminder leaves the lists and can no longer be cancelled. Its message stays on the desk.
- A reminder of an archived agent is dropped when it comes due.
