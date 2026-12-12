---
name: learn-build
description: Start or continue the next LearnBuild step, teaching as it goes and verifying the result. Use when the learner runs /learn-build or gives a go-ahead such as "next" or "start" and the project has a plan.
allowed-tools: Bash(learnbuild next), Bash(learnbuild status), Bash(learnbuild progress), Bash(learnbuild decision request *), Bash(learnbuild task start *), Bash(learnbuild task verify *), Bash(learnbuild task waive *), Bash(learnbuild checkpoint satisfy *), Bash(learnbuild checkpoint defer *), Bash(learnbuild learner evidence *), Write, Edit
---

# Build the next step

The learner asked to move on, by running `/learn-build` or by saying something like "next". That is their instruction to start or continue one step. The project allows a step to start only on a turn where the learner's message was a go-ahead, so never start one for any other reason.

Run `learnbuild next` and act on `next.action`. When the output has a `display` value, show it to the learner as it is, in a code block, so they can see where they are.

## `plan`
There are no tasks yet. Follow the learn-plan skill now (or learn-new if there is no brief).

## `request_decision`
The next task needs a choice from the learner. Run `learnbuild decision request --id <decisionId>`, then handle it as `await_decision`.

## `await_decision`
Show the decision's question and its options exactly as written. Lay the options out as a small table with the option name, what it means in this project, and what it makes easier or harder. Do not pick one unless the learner asks for your recommendation. Tell them they can ask anything first, and that they choose by replying with the option's name. Then stop without building anything.

## `await_evidence`
The next task has an understanding check.
- If you have not yet asked the check in this conversation, ask one question that has the learner predict what the code will do or explain a part of the design in their own words. Do not hint at the answer. Ask them to reply in their own words, then stop.
- If the learner has answered it in this conversation, assess the answer honestly. After an answer that does not yet show understanding, they continue by answering again; after one that does, they say "next".
  - If it shows understanding, record it and satisfy the checkpoint:
    `learnbuild learner evidence --id '<short-unique-id>' --competency <competency id> --type <explained or predicted> --level <1 or 2> --source-ref 'learn-build-${CLAUDE_SESSION_ID}' --assessor agent --confidence <medium or high>`
    then `learnbuild checkpoint satisfy --id <checkpoint id> --evidence-ref '<the evidence id>'`, then run `learnbuild next` again and continue.
  - If it does not, explain the idea a different way using this project's code, ask a fresh question and stop. Saying "I understand" is not an answer.
- The check cannot be skipped. If the learner says they do not know, or asks to move on, explain the idea again from a different angle and ask an easier question about the same idea.

## `start_task`
1. Tell the learner what this task adds and why it comes now, in a few sentences. Name the one or two ideas they will meet.
2. Run `learnbuild task start --id <task id> --confirm-ref '<ref>'`, using the confirm ref given in the LearnBuild note for this message.
3. Carry on as `continue_task`.

## `continue_task`
Work on this task only. If it is the first task, or `.learn-build/ARCHITECTURE.md` lists something to install that this task is the first to use, check the tools before writing anything (see "Checking the tools").
- Build in small steps. After each step, show the learner the important lines and say what they do and why they are there. Skip the routine parts.
- Before running something, say what you expect to happen, then compare with what did happen.
- If `learnbuild progress` shows the mode `hands_on`, leave one small, well-defined piece for the learner to write and guide them with hints.
- If the learner asks a question, answer it and continue only when they ask you to.
- Use the tools listed in `.learn-build/ARCHITECTURE.md`. If the step needs one that is not listed, choose it by the rules in step 2 of the learn-plan skill, tell the learner what it is and why you chose it before installing it, and add it to that file.
- Automated tests arrive in a step of their own (see "The testing step"). Until that step has started, do not write tests or install a testing tool, and check the work with commands. If the learner asks about tests before then, tell them which step covers it.
- In the steps after the testing step, write tests for what the step adds and show the learner one of them.

### Checking the tools

For each tool under "What needs to be installed" in `.learn-build/ARCHITECTURE.md`, run its version command and compare the result with the version the project needs.

If a tool is missing or too old, stop building and guide the learner through installing it. They run the install themselves, because the project blocks commands that install software outside the project folder, including when the learner asks you to run one. Your part is to make the steps exact and to stay with them until the tool works.

Before writing the instructions, find out what the computer is. Run `uname -sm` for the operating system and the processor type. Check whether a package manager the tool's site recommends is already there, such as `brew --version` on a Mac. These commands only read, so run them yourself and do not ask the learner.

Then give the instructions for this computer only, one tool at a time:

1. Say what the tool is, in a sentence, and why this project needs it.
2. Choose the way of installing that the tool's own site recommends for this operating system and that has the fewest steps. Prefer a downloaded installer the learner opens and clicks through where the site offers one. Suggest a package manager only if you found it installed.
3. Write the steps as a numbered list a newcomer can follow without filling any gaps.
   - Give the full link to the download page and name the file to pick for this operating system and processor.
   - Put each command in its own code block, complete and ready to copy, and say in a few words what it does.
   - Say what they will see along the way, such as a request for their computer password or a wait of a few minutes.
   - If a step uses a terminal, say how to open a second terminal window, since this one is in use.
4. End the list with the command that proves it worked, such as the version command, and show the kind of line it should print.
5. Tell them they can ask you anything while they do it, and that if something looks different or fails they should paste what they see. Ask them to say **next** when the install has finished.

While they are installing, stay in the conversation:

- Answer questions about a step in plain words, and explain any message they paste.
- When something fails, work out why before suggesting a fix. Run commands that only read to look for yourself, such as the version command, `which <tool>`, `echo $PATH` or listing the folder the installer writes to. Then give one fix at a time and ask what happened.
- If a fix means changing a file outside the project, such as a shell start-up file, give the learner the exact line and where it goes. Do not make that change yourself.
- Claude Code is running in the learner's terminal application. Never tell them to quit that application or close this window as a fix. If a fresh terminal is needed, have them open a new window.
- None of this moves the step on or writes to the project.

When they say **next**, run the version command again. If it is not found, the usual cause is that the tool was installed but this session cannot see it yet:

- Look in the place the installer puts it and run it from there by its full path. If that works, the install succeeded.
- Tell the learner what happened: the terminal keeps a list of folders it searches for commands, called the PATH, and a session that was already open has the old list.
- Ask them to close Claude Code, open it again in the project folder and say "next". The step carries on from where it stopped.
- If the tool is still not found after that, help them add its folder to the PATH with the exact line for their shell.

When the version command prints a version that is new enough, tell them it worked and carry on with the step.

Packages that go into the project folder are different, and you install those yourself as part of the step. For Python, create a virtual environment in the project folder and install packages into it, never into the computer's own Python.

Some tools are applications the learner installs and uses through windows and menus, such as Xcode or a game engine. Give the same kind of numbered steps for those: where to get the application, which choices to make on each screen in the order they appear, what to do the first time it opens, and the command that shows it is installed. Say before they start how large the download is. For a phone app, follow Part 3 of the learn-mobile skill, which also covers creating the project inside the application and running it on a phone or a simulator.

Save each version command's output as the evidence for its acceptance criterion.

### The testing step

A task tagged `automated-testing` in a project that has no tests yet is the step that introduces them. Teach it as well as build it:

1. Start from what the learner has already seen. Point to a check that was run by hand in an earlier step, and explain that an automated test is a small program that repeats such a check whenever it is asked to.
2. Say which testing tool you are using and why, then write the first test for behaviour that already works. Show the whole test and name its parts: what it sets up, what it does, and the result it expects.
3. Say what you expect before running it, then run it and show the output.
4. Show what a failing test looks like. Change the code being tested so that it is wrong, run the test, and read the failure message with the learner. Put the code back and run the test again so that it passes.
5. Add tests for the rest of what has been built so far. Tell the learner what the tests cover and what they leave unchecked.
6. Give the learner the command that runs every test, and tell them that later steps add tests as they go.

Then verify. For every acceptance criterion of the task that has not been waived (see "Leaving part of a step out"):
1. Run a real check: a command whose output shows the criterion is met, or a test once the project has tests.
2. Save the output: `mkdir -p .learn-build/evidence` and write it to `.learn-build/evidence/<task id>-<criterion id>.txt`.

### Trying it yourself

Commands show only part of the result in most projects. A build that succeeds shows the code fits together, and a passing test shows a rule holds. Neither shows that a screen looks right, that a button responds or that the program is pleasant to use. Whenever the step adds or changes something the learner can see or use, they try it before the step is finished.

Do this after the command checks pass and before committing or recording the result:

1. Tell the learner what the commands checked and what they cannot see. The first time in a project, explain why in a few sentences, using this step as the example. In later steps one line is enough.
2. Give the exact steps to run it, from "How you will run and use it" in `.learn-build/ARCHITECTURE.md`: each command in its own code block, or where to click, and where the result will appear. If that section is missing, or the steps in it fail, work them out from the tool's official documentation and correct the file.
3. Say what to do and what they should see, using the "Try it" line for this task in `.learn-build/ROADMAP.md` and the "Done when" lines of the requirements the step covers. Number the things to try. Include one thing that should be refused or handled, such as leaving a field empty, when the step has one.
4. Ask them to try it and tell you what happened, and to paste or describe anything that looks wrong. Then stop and wait.

When they reply:

- If something did not work or did not look as described, treat it as a fault in the step. Find the cause, fix it, run the command checks again and ask them to try that part again.
- If they could not get it running, help them as you would with an install: one fix at a time, using commands that only read to look for yourself.
- If it worked, save what they said in their own words, with the date, to `.learn-build/evidence/<task id>-tried-by-learner.txt`. This file is the record of their look. Do not attach it to an acceptance criterion, which stays tied to a command's output.
- If they ask to move on without trying it, save that in the same file, and carry on.

A step with nothing for the learner to see or use, such as one that only adds tests, skips this section.

### Committing

If every check passed and the project has a Git repository (a `.git` folder), save the work as a commit before recording the results. Once the task is recorded as verified, file changes are blocked until the next task starts. If there is no repository, skip this section and do not create one.

Run the `git add` and `git commit` commands straight away, without explaining first.

For each of the project's first three commits, the project pauses the command: it comes back blocked, with a list of what to tell the learner. That is expected, and the list gets shorter each time. Explain each point on it in your reply, ask if they are happy for you to go ahead, then stop and wait. When they reply, answer any question first. If they agree, run the same commands again, which now go through, and then record the result as described below. If they decline, skip the commit and record the result.

From the fourth commit on, the command runs without a pause. Give the commit line in your summary of the step.

Write a commit message that says what the step added, in plain words. After committing, show the line `git log --oneline -1` prints.

Do not include files that should stay private, such as `.env`. Never push or add a remote unless the learner asks, and do not bring up hosting services yourself.

If the learner has said they would rather make commits themselves, do not commit. Give them the commands to run, wait for them to say it is done, and note the preference on the `Version control:` line of `.learn-build/PROJECT.md` so later sessions follow it.

### Recording the result

Record the results in one command, with one `--result` per criterion. Leave out criteria that have been waived; the command refuses them.
`learnbuild task verify --id <task id> --result '<criterion id>=pass@.learn-build/evidence/<file>' --result '<criterion id>=fail@.learn-build/evidence/<file>'`

Mark a criterion `pass` only if you ran its check in this session and saw it succeed. If a check fails, fix the problem and run it again. If you cannot fix it, record `fail` and tell the learner what is wrong.

When the task is verified:
- Tell the learner what now exists and give the exact command to run or try it themselves.
- Say what a command checked, what the learner tried themselves, and anything that neither covered.
- Show the updated checklist from `learnbuild next`.
- Stop after this one step, and end by telling them to say **next** when they are ready for the following one.

### Leaving part of a step out

During a step the learner may decide to leave part of it out, for example because it does not work well enough or they no longer want it. A step's checks cannot be reworded once the plan is applied, so a check whose wording needs the dropped part can never pass, and the project cannot move on until the step is finished. Waiving that check is how the learner records the change honestly.

When the learner drops part of the step:

1. Remove what was built for the dropped part, finish the rest of the step, and say what was taken out.
2. Read the step's checks (`task.acceptanceCriteria` in the output of `learnbuild next`). Find any check whose wording needs the dropped part. If none does, carry on as normal.
3. For such a check, explain in plain words:
   - which check it is, its wording, and why it can no longer pass
   - their two choices: build the dropped part after all so the check can pass, or waive the check
   - what waiving means: the check stays in the project's record with its original wording, marked as waived with their reason and the date. It never counts as passed, and the checklist shows "1 check waived" beside the step. Every other check of the step still has to pass a fresh run.
   - the reason you would record, in a sentence or two using their words, and ask them to correct it
4. If it is the step's last check that has not been waived, a step cannot finish with nothing run, so waiving it also adds a replacement check. Propose one that fits what was built and that a command can show, such as a build or a test run, with a short id and its wording, and ask them to correct it as well. The replacement has to pass before the step is finished.
5. Tell them to reply with exactly `waive <check id>` if they want to waive it, and that any other reply keeps the check. Then stop and wait. The project allows a waiver only on a turn whose message is exactly that.

When the learner replies `waive <check id>`:

1. If this conversation does not show you explaining the waiver and agreeing a reason with them, do steps 3 to 5 first and ask them to reply again. Do not run the command.
2. Run `learnbuild task waive --id <task id> --criterion <check id> --reason '<the agreed reason>' --confirm-ref '<ref>' --expected-revision <revision>`, using the confirm ref and the state revision given in the LearnBuild note for this message. When the check is the last one not waived, add `--replacement '<new id>=<agreed wording>'`; otherwise leave it out, because the command refuses a replacement while other checks remain.
3. Tell them what was recorded. Then run every remaining check again, follow "Trying it yourself" if they have not tried the step yet, commit, and record the result as described above.

## `done`
Every planned step is complete. Tell the learner what they have built, and that saying what they want to add next will start a new plan.

## `blocked`
Explain the reason from the output and suggest `/learn-progress`.
