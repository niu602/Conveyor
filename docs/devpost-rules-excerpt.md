# Devpost official rules — verbatim excerpts (read 2026-12-01)

Source pages (read in a real browser on 2026-12-01, Beijing time; the user's Devpost account is registered for this hackathon):

- Overview: https://cognizant-agenticweb.devpost.com/
- Official Rules: https://cognizant-agenticweb.devpost.com/rules

Everything under "Verbatim" is copied word for word. Nothing below is paraphrased inside a Verbatim block. The "Conveyor note" lines are our reading, not the organizer's text.

## 1. Dates (Official Rules §1)

Verbatim:

> Submission Period: Wednesday, November 11, 2026 (8:00 pm Pacific Time) – Monday, January 11, 2027 (8:00 am Pacific Time) ("Submission Period").
>
> Judging Period: Monday, January 11, 2027 (10:00 am Pacific Time) – Monday, January 18, 2027 (5:00 pm Pacific Time) ("Judging Period").
>
> Winners Announced: On or around Tuesday, January 19, 2027 (8:00 am Pacific Time).

Conveyor note: submission deadline = 2027-01-12 00:00 Beijing. The project must stay reachable until the Judging Period ends = 2027-01-19 09:00 Beijing.

## 2. Which specification version binds us (Project Requirements)

Verbatim:

> What to Create: Entrants must create a working open agentic website built with standard open web technologies that conforms to the open agentic web specification published at https://github.com/cognizant-ai-labs/agentic-web as of the start of the Submission Period (each a "Project").

Conveyor note (verified with git on 2026-12-01): the repository HEAD at the start of the Submission Period was `7ed3329` (2026-11-11, MVP Profile 0.2). The current main `90d561d` (MVP Profile 0.3, 2026-11-18) differs in the spec document only by version header, two link fixes, one typo and one duplicated heading (`git diff 7ed3329..90d561d -- docs/worldwide_agentic_web_mvp_spec.md`, 49 diff lines). The `skills/agentify-website` toolkit was added after 2026-11-11; it is tooling, not a spec clause. Maintainer confirmation that Stage One accepts either 0.2 or 0.3: https://github.com/cognizant-ai-labs/agentic-web/discussions/54.

## 3. Submission Requirements (what the public URL must contain)

Verbatim:

> Provide the URL to your (public) open agentic web site. It must contain the following:
> a publicly accessible conforming `.json` file that describes an agent network and its capabilities
> a `runtime` file that can run the agent network in the browser
> an interface that allows users or agents to interact with the agent network
> an optional interface that allows users to configure LLMs and keys to be used by the agents
> the agent network should be able to interact with the website, optionally with other agentic websites, and/or be called by other agentic websites
>
> Include a text description that should explain the features and functionality of your Project.
>
> Provide one or more screenshots of your website.

## 4. Video (Submission Requirements)

Verbatim (Overview page wording):

> Include a video of you demonstrating your Project in a browser. The video portion of the Submission:
> should be less than two (2) minutes. Judges are not required to watch beyond two minutes
> should include footage that shows the Project running in a web browser
> must include the Entrant explaining the Project (not AI generated)
> must be uploaded to and made publicly visible on YouTube and a link to the video must be provided on the submission form on the Hackathon Website; and
> must not include third party trademarks, or copyrighted music or other material unless the Entrant has permission to use such material.

Conveyor note: no on-camera requirement and no language requirement in this clause.

## 5. Language Requirements

Verbatim:

> All Submission materials must be in English or, if not in English, the Entrant must provide an English translation of the demonstration video, text description, and testing instructions as well as all other materials submitted.

Conveyor note: a Chinese-narrated video is compliant if it ships with an English translation (burned-in English subtitles + English transcript in the YouTube description). All text materials will be in English.

## 6. Testing

Verbatim:

> Access must be provided to an Entrant's working Project for judging and testing by providing a link to a website, functioning demo, or a test build. The Entrant must make the Project available free of charge and without any restriction, for testing, evaluation and use by the Sponsor, Administrator and Judges until the Judging Period ends. Judges are not required to test the Project and may choose to judge based solely on the text description, images, and video provided in the Submission.

Conveyor note: the publisher-funded gateway must not put a judge behind a 429 or a login wall during the Judging Period.

## 7. Judging (Official Rules §6)

Verbatim:

> Stage One) The first stage will determine via pass/fail whether the Project is a conforming open agentic website as described in Submission Requirements
>
> Stage Two) All Submissions that pass Stage One will be evaluated in Stage Two based on the following equally weighted criteria (the "Judging Criteria"), and according to the sole and absolute discretion of the judges:
>
> Technological Implementation: How well is the project built, and how effectively does it use the open agentic web specification?
> Design: Does the project deliver a complete, coherent product experience not just a technical proof of concept?
> Potential Impact: Does the project make a credible, specific case for solving a real problem for a real audience and does the solution actually address it based on what's demonstrated? Does the project include any tools or services the Entrant built and shared with the community while creating the Project?
> Quality of the Idea: Is this a creative, non-obvious use of an open agentic website and does the team show genuine understanding of the problem space?

Verbatim (tie-breaking):

> For each Prize listed below, if two or more Submissions are tied, the tied Submission with the highest score in the first applicable criterion listed above will be considered the higher scoring Submission. In the event any ties remain, this process will be repeated, as needed, by comparing the tied Submissions' scores on the next applicable criterion.

Judges listed on the Overview page: Babak Hodjat (Chief AI Officer, Cognizant), Ramesh Raskar (MIT / Project NANDA), Risto Miikkulainen (UT Austin).

## 8. Prizes (Official Rules §8)

Verbatim table values: First Prize $5,000 USD + $1,500 USD Otari credits + Swag + Social Promotion (1 winner, all eligible submissions); Second Prize $3,000 USD + $750 USD Otari credits (1); Third Prize $2,000 USD + $500 USD Otari credits (1); Employee Prize $250 USD Otari credits (1, Employee Entrants only).

Conveyor note: $10,000 cash in total; the "$13,000" figure used earlier = cash + Otari credits. "A submission is eligible to receive up to one (1) prize."

## 9. Other clauses that touch our plan

Verbatim (Multiple Submissions):

> An Entrant may submit more than one Submission, however, each Submission must be unique and substantially different from each of the Entrant's other Submissions, as determined by the Sponsor and Devpost in their sole discretion.

Verbatim (Modifications after the Submission Period):

> Once the Submission Period has ended, you may not make any changes or alterations to your Submission, but you may continue to update the Project in your Devpost portfolio.

Verbatim (New & Existing / Third Party Integrations):

> Projects must be either newly created by the Entrant or, if the Entrant's Project existed prior to the Hackathon Submission Period, must have been significantly updated after the start of the Hackathon Submission Period. Entrants should explain how their Project was significantly updated during the Submission Period.
>
> Third Party Integrations: If a Project integrates any third-party SDK, APIs and/or data, Entrant must be authorized to use them in accordance with any terms and conditions or licensing requirements of the tool.

Eligibility (paraphrased): individuals of legal age of majority; excluded jurisdictions include Brazil, Quebec, Russia, Crimea, Cuba, Iran and North Korea — mainland China is not excluded.

## 10. Optional-but-encouraged clause (Overview page)

Verbatim:

> Optional but encouraged: Entrants who build additional tools or services while creating their Project and share them with the community may describe and link them in their Submission. These may be considered under the Potential Impact criterion.

Conveyor note: this is the clause the `counter-kit` primitive library and its documentation are submitted under.

## 11. Organizer clarification on the video's "not AI generated" clause

Thread: Devpost discussion **45978**, answered by **Olivier Francon (MANAGER)** — https://cognizant-agenticweb.devpost.com/discussions/45978

Verbatim (organizer's reply):

> voice over is fine. Feel free to use a text-to-speech voiceover tool. The "not AI generated" rule applies to the images themselves: we want to see real footage of the project running in a browser, and NOT an AI generated video of a website.

Conveyor note: **配音可以用 AI（含 TTS）；画面必须是真实浏览器录屏**，不得用 AI 生成的"网站视频"冒充运行画面。这条答复把 §4 的 "must include the Entrant explaining the Project (not AI generated)" 的适用范围限定在**图像本身**，不限制旁白。

Provenance: the reply text above is the entrant's transcription of the thread. Automated retrieval of the thread URL is refused by Devpost's robots.txt, so this entry was not machine-verified on the day it was added; the thread ID, author and role are as read by the entrant in a real browser.

Conveyor note (footage policy, superseding any earlier reuse plan): **全部镜头从线上站重新录制**。M2 时期的屏录（`docs/m2-acceptance/`）与 8.1 的 headless 静帧仅作为历史工程证据保留，**不用作参赛视频画面**。
