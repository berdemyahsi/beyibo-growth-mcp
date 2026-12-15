/**
 * Local editorial recipes. Captured copy stays in the evidence block. Proposed
 * shots use an example task chosen from the copy, never a guessed brand claim.
 */
const TASKS = [
  {
    when: /chopping|meal kit|prep tray|pre[- ]?chopped|dinner box|meal box|yemek kutusu/u,
    input: "a dinner box", field: "the portion count", outcome: "the plated dinner", alternative: "a grocery run",
    noun: "the dinner kit", hook: "How much prep is left?", headline: "See Dinner Prep In Full",
    shot: "Unpack the exact meal kit. Lay out its contents next to anything the cook must supply, then time the first step.",
    proof: "Hold the plated serving beside the prep tools and a card listing the actual prep and cooking times.",
    next: "Check the menu", target: "the demonstrated recipe, contents and portions", event: "paid orders"
  },
  {
    when: /(?:daily|each day|today.s|günlük).{0,18}(?:horoscope|reading|burç)|horoscope.{0,15}(?:bed|morning)/u,
    input: "a sample reading", field: "the journal date", outcome: "the saved note", alternative: "a paper journal",
    noun: "the evening reading", hook: "What would you keep from today?", headline: "Save A Daily Reading",
    shot: "Open a fictional daily reading. Select one line, add a journal note and save it under today’s date.",
    proof: "Reopen the entry in the journal and highlight the original line beside the saved note. Label it as entertainment.",
    next: "Read a sample", target: "the sample reading and its journal action", event: "first saved readings"
  },

  {
    when: /portion plate|bento box|tabak seti/u,
    input: "a packed lunch", field: "the portion size", outcome: "the sealed plate", alternative: "a standard lunch box",
    noun: "the lunch plate", hook: "Will lunch fit with the lid on?", headline: "See The Plate Packed",
    shot: "Place a sandwich, berries and a dip cup beside the empty plate. Pack them in one overhead take.",
    proof: "Close the lid, turn the plate sideways, then open it on the same counter.",
    next: "See the dimensions", target: "the size chart beside the photographed plate", event: "paid orders"
  },
  {
    when: /spice (?:box|kit|mix)|seasoning kit|baharat/u,
    input: "a spice pouch", field: "the serving label", outcome: "the plated dish", alternative: "a separate spice blend",
    noun: "the spice box", hook: "What can one pouch season?", headline: "Inside The Spice Box",
    shot: "Empty one kit onto a cutting board. Hold the packet label in focus and tip a measured spoonful into a pan.",
    proof: "Show the cooked portion next to the opened pouch and the actual contents list.",
    next: "See what’s in the box", target: "the exact kit, pack count and delivered price", event: "paid orders"
  },
  {
    when: /reading deck|tarot (?:deck|cards)|card deck|kart destesi/u,
    input: "a face-down card", field: "the printed symbol", outcome: "the guidebook entry", alternative: "a paper reference sheet",
    noun: "the reading deck", hook: "What’s on the back of this card?", headline: "See A Card Up Close",
    shot: "Fan the deck on a dark mat, draw one card and turn it over beside the guidebook.",
    proof: "Match its symbol to the printed entry. Hold both in focus, including the edge of the box.",
    next: "View the deck", target: "the pictured edition and its contents", event: "paid orders"
  },
  {
    when: /planner (?:bundle|pad|set)|paper planner|printed planner|ajanda seti/u,
    input: "a moved class", field: "the new time", outcome: "the revised spread", alternative: "a wall calendar",
    noun: "the weekly spread", hook: "Where does a moved class go?", headline: "Look Inside The Planner",
    shot: "Open the undated spread. Write three classes in pen and move one with a sticky tab.",
    proof: "Flip the page to show ink bleed, scale and binding in desk light.",
    next: "See the inside pages", target: "the same planner size and page layout", event: "paid orders"
  },
  {
    when: /shopping list|grocery (?:bill|list)|market listesi/u,
    input: "two recipes", field: "the combined quantity", outcome: "the checked grocery list", alternative: "a paper shopping list",
    noun: "the grocery list", hook: "Why buy onions twice?", headline: "Build One Grocery List",
    shot: "Select two recipes that use onions. Add both to the week, then open the combined list.",
    proof: "Circle the quantity, tick off what is in the cupboard and reopen the list.",
    next: "Build a list", target: "two example recipes and an empty grocery list", event: "first saved grocery lists"
  },
  {
    when: /recipe|leftover|fridge|zucchini|dinner|pantry|cooks?\b|cooking|ingredients? on hand|yemek tarifi|dolab|tarif(?:ler|i)?\b/u,
    input: "one zucchini", field: "the ingredient list", outcome: "the saved recipe", alternative: "a printed cookbook",
    noun: "tonight’s dinner", hook: "Can I cook straight from the fridge?", headline: "Cook With What You Have",
    shot: "Open a nearly empty fridge. Put the zucchini beside the phone, choose it as an ingredient and open a matching recipe.",
    proof: "Check the extra ingredients against the counter. Save the recipe and match-cut to the plated dish.",
    next: "Find a recipe", target: "the ingredient picker with a visible recipe preview", event: "first saved recipes"
  },
  {
    when: /calorie|calories|macros?\b|meal|food (?:diary|log|scan)|lunch|portion|weighing|kalori|öğün/u,
    input: "a half-eaten bowl", field: "the serving size", outcome: "the saved portion", alternative: "a kitchen scale",
    noun: "the meal log", hook: "Half a bowl. What gets logged?", headline: "Check Your Meal Log",
    shot: "Film a half-eaten bowl beside the phone. Scan it, open the serving field and change one bowl to half.",
    proof: "Hold on the changed quantity, save, then reopen the diary on the same date. Keep the bowl in frame.",
    next: "Log a meal", target: "the meal entry screen with the portion control visible", event: "first saved meals"
  },
  {
    when: /birth (?:time|chart)|horoscope|pillar|bazi|natal|zodiac|astrolo|their charts|doğum saati|yıldız harita|burç/u,
    input: "a fictional birth date", field: "the birth hour", outcome: "the calculated chart", alternative: "a printed chart table",
    noun: "the birth chart", hook: "What changes if the hour is wrong?", headline: "Compare Two Birth Times",
    shot: "Record a fictional profile twice. Leave the date and city fixed, change only the hour, then align the two charts.",
    proof: "Outline one field that actually changed and one that stayed put. Show the interpretation as entertainment.",
    next: "View a sample chart", target: "the same fictional example with an editable time field", event: "first completed charts"
  },
  {
    when: /reading goal|books? (?:a|this) year|reading habit|kitap oku/u,
    input: "an open book", field: "the page number", outcome: "the updated reading total", alternative: "a bookmark",
    noun: "the reading goal", hook: "Does one page count?", headline: "Track One Page Today",
    shot: "Frame the page number and the progress field together. Advance one page and enter the new number.",
    proof: "Reopen the book detail and point to the new total and date.",
    next: "Log a page", target: "the first book and progress fields", event: "first reading logs"
  },
  {
    when: /streak|habit|check[ -]?in|daily ritual|starting over|motivation|zincir|alışkanlık|serim/u,
    input: "a calendar showing a missed Tuesday", field: "the check-in date", outcome: "the marked calendar", alternative: "a paper habit tracker",
    noun: "the next check-in", hook: "I missed Tuesday. Now what?", headline: "Restart A Missed Habit",
    shot: "Frame an empty Tuesday on the habit calendar. Tap Wednesday, complete one small action and check it off.",
    proof: "Reopen the week. Keep Tuesday’s gap and Wednesday’s completed mark visible together.",
    next: "Start one habit", target: "one editable habit and its first check-in", event: "first habit check-ins"
  },
  {
    when: /tasks?|checklist|to[ -]?do|paper lists|calendar|timers|planner|productivity|reschedule|görev|planla/u,
    input: "an overdue task", field: "the due date", outcome: "tomorrow’s list", alternative: "a sticky note",
    noun: "the task list", hook: "Can this wait until tomorrow?", headline: "Move One Task To Tomorrow",
    shot: "Write one overdue task on a sticky note. Show it in Today, move it to Tomorrow and open the new day.",
    proof: "Hold both lists side by side. Count the moved item once and point to its new date.",
    next: "Plan tomorrow", target: "the day view with one editable task", event: "first scheduled tasks"
  },
  {
    when: /language|vocabulary|fluent|spanish|pronunciation|ingilizce/u,
    input: "a coffee order", field: "the missed word", outcome: "the recorded answer", alternative: "a phrasebook",
    noun: "the first lesson", hook: "Can I order coffee out loud?", headline: "Try A Café Conversation",
    shot: "Set down a coffee cup and start one speaking exercise. Record a full answer with the mic indicator visible.",
    proof: "Play the answer back, repeat the missed word and show the saved lesson.",
    next: "Try a lesson", target: "the same speaking exercise", event: "first completed lessons"
  },
  {
    when: /sleep|meditat|breathing|bedtime|uyku/u,
    input: "a sample track", field: "the stop time", outcome: "the active player", alternative: "a bedside radio",
    noun: "the bedtime track", hook: "What plays after the lights go out?", headline: "Preview A Bedtime Track",
    shot: "Dim the lamp, choose a short track, set its stop time and lock the phone with sound on.",
    proof: "Show the player and timer together. Leave a beat of actual audio under the closing card.",
    next: "Hear a preview", target: "the featured track and its play button", event: "first completed sessions"
  }
];

const GOODS = {
  input: "a sealed parcel", field: "the selected option", outcome: "the unpacked order", alternative: "a trip to the shop",
  noun: "the order", hook: "What actually arrives?", headline: "See What Arrives",
  shot: "Match the item on the order screen to a sealed parcel. Break the seal and lay every included item on a clean table.",
  proof: "Hold the selected option beside the physical label, then show the cart total with delivery.",
  next: "Check the options", target: "the same item, selected option and delivery terms", event: "paid orders"
};

const DEFAULT_TASK = {
  input: "a sample entry", field: "the first choice", outcome: "the saved result", alternative: "a handwritten note",
  noun: "the first result", hook: "What’s saved when I come back?", headline: "Try The First Step",
  shot: "Start on a fresh account. Enter one recognizable example, complete the first task and close the product.",
  proof: "Reopen it and locate the same result. Hold the input and saved state side by side.",
  next: "Try the first step", target: "the action shown in the recording", event: "first completed tasks"
};

// A repeat subject needs a different experiment, not the same film with
// different captions. Use a narrower test only when the copy supports it.
const SPECIFIC_TESTS = [
  {
    angle: "Speed Effort", when: /weigh|portion|meal|lunch|food log|kalori|öğün/u,
    noun: "logging lunch", hook: "Is the scale actually slower?", headline: "Time A Lunch Entry",
    shot: "Split the frame. On the left, weigh the avocado and type the portion. On the right, photograph the same plate and check the suggested amount.",
    proof: "Stop both timers on Save. Hold both portions and elapsed times together. Keep whichever method was faster, even if it was manual.",
    next: "Time your first log", target: "the meal logger with manual and camera entry visible", event: "first saved meals"
  },
  {
    angle: "Social Proof", when: /charts?|bazi|zodiac|birth time|astrolo/u,
    noun: "a chart comparison", hook: "Two friends. One chart. Same read?", headline: "Read A Sample Chart",
    shot: "Hand two friends the same fictional chart. Each marks the first symbol they would open. Show both choices before either person speaks.",
    proof: "Open each chosen symbol. Hold the actual explanation beside the person who picked it. Label the example as entertainment.",
    next: "Explore the sample", target: "the example chart with the two marked symbols", event: "first completed charts"
  },
  {
    angle: "Community Belonging", when: /recipe|cook|kitchen|dinner|tarif/u,
    noun: "a two-cook challenge", hook: "Same pantry. What would you make?", headline: "Take A Pantry Challenge",
    shot: "Give both cooks the same three ingredients. Each opens the picker and chooses a different qualifying recipe. Keep both ingredient lists visible.",
    proof: "Cut from each saved recipe to its finished plate. Invite the viewer to choose a dish without promising a built-in social feature.",
    next: "Pick your dish", target: "the same three ingredients in the recipe finder", event: "first saved recipes"
  },
  {
    angle: "Before After", when: /morning|checklist|task list|to[ -]?do|görev/u,
    noun: "one morning checklist", hook: "What changed before I left home?", headline: "Finish A Morning Checklist",
    shot: "Frame a three-item morning list beside keys and a lunch bag. Pack the lunch, put the keys in a pocket and check off those two rows.",
    proof: "Overlay the original list, then wipe to the two checkmarks. Leave the third row unfinished and show what remains.",
    next: "Make a short list", target: "a blank checklist with the add action in view", event: "first completed checklist items"
  }
];


// Direct the middle of a single-category batch as well as the opening.
// These are props for a proposed test. They are never attributed to the ad.
function directScene(angle, task) {
  const { input, field, outcome, alternative } = task;
  const take = (hook, shot, proof) => ({ ...task, hook, shot, proof });
  switch (angle) {
    case "First-Person Story":
      if (task.event === "first saved recipes") return take("One zucchini. What’s for dinner?",
        "Record a fridge-door point of view. Put one zucchini and an egg on the counter and enter both. Let the creator reject a recipe if a third ingredient is missing.",
        "Reopen the saved recipe beside the actual plate. Point to the substitution the creator made, if any.");
      return take(`I nearly gave up on ${task.noun}.`,
        `Show ${input} from the creator’s seat. Have them point to ${field}, say what they expect, then try it without a second take.`,
        `Cut to their first reaction alongside ${outcome}. Keep a correction in the edit if the first attempt fails.`);
    case "Switcher Comparison":
      return take(`Is ${alternative} still worth it?`,
        `Give both sides ${input}. On the left use ${alternative}. On the right use the product, keeping ${field} in the crop.`,
        `Freeze both at ${outcome}. Mark the actions on each side and leave any extra correction in the count.`);
    case "Before After":
      return take(`Look twice at ${field}.`,
        `Frame ${input} beside the untouched screen. Capture a still, finish the task and slide between the two states without moving the camera.`,
        `Circle only ${field}. End on ${outcome}, with the original still inset for comparison.`);
    case "Expert Authority":
      return take(`Would ${field} pass a spot check?`,
        `Give a qualified reviewer ${input}. Film them working independently on paper, then reveal ${field} on screen.`,
        `Line up the reviewer’s note beside ${outcome}. Keep any disagreement visible and demonstrate how to check it.`);
    case "Social Proof":
      return take(`Could I repeat that with ${input}?`,
        `Get permission to show one real customer’s method. Put their instruction beside ${input} and follow it on a clean setup.`,
        `Compare ${field} with the instruction. Show ${outcome} before displaying the credited quote.`);
    case "Pain Point":
      return take(`What if ${field} is wrong?`,
        `Start with ${input}. Make one reversible mistake in ${field} and show the exact point where it gets in the way.`,
        `Back up one step, correct it and show ${outcome}. Let the viewer see which details survived the correction.`);
    case "Speed Effort":
      return take(`How long from start to ${outcome}?`,
        `Begin with ${input} and an untouched device. Complete ${task.noun} on camera, keeping ${field} and the clock readable.`,
        `Freeze the clock at ${outcome}. Include loading, corrections and setup in the elapsed time.`);
    case "Community Belonging":
      return take(`Would we choose the same thing?`,
        `Pass ${input} from one creator to another across a match cut. Each chooses a different starting point and explains their choice.`,
        `Bring ${outcome} into both halves. Label the two choices and ask viewers which route they would take.`);
    case "AI Personalization":
      return take(`Does ${field} change the result?`,
        `Duplicate ${input} in two test accounts. Leave one as the control and change only ${field} in the other.`,
        `Align both versions of ${outcome}. Highlight a verified difference or show an unchanged result if that is what happened.`);
    case "Daily Ritual":
      if (task.event === "first habit check-ins" || task.event === "first saved readings") return task;
      return take(`Here’s my cue for ${task.noun}.`,
        `Set ${input} beside a recurring daily cue. Follow the same motion on two different days, keeping the date visible.`,
        `Stack the two takes vertically. Pause at ${outcome} and show how to resume after missing a day.`);
    case "Simplicity":
      return take(`Can I find ${field} without help?`,
        `Put ${input} in front of a new user. Give them one goal and leave the camera rolling while they look for ${field}.`,
        `Play back their route to ${outcome}. Mark every pause, including a wrong turn if one occurs.`);
    case "Outcome Promise":
      return take(`What does ${outcome} look like?`,
        `Shoot ${outcome} first. Cover it with a card showing ${input}, then pull the card away as the real steps play in reverse.`,
        `Replay the critical step forward. Point to ${field} so the viewer can reproduce it independently.`);
    case "Money Saver":
      return take(`What does ${task.noun} really cost?`,
        `Write down what ${alternative} costs for one use. Repeat with the product, holding ${input} constant. Show all fees and quantities.`,
        `Place both totals beside ${outcome}. State the comparison period and leave out any unverified saving.`);
    case "Fear of Loss":
      return take(`If I stop here, what survives?`,
        `Record ${input} and interrupt the task just after ${field} is set. Reopen the product from a clean start.`,
        `Show what persisted, recover any missing step and end on ${outcome}. Retain the recovery time in the edit.`);
    case "Free Trial Offer":
      return take(`Where does the offer end?`,
        `Frame ${input} beside the exact offer terms. Open the last included action and the first paid choice with the price in frame.`,
        `Place ${outcome} beside the amount due today and any renewal date. Check both against the real checkout.`);
    case "Urgency Scarcity":
      return take(`Can I still get ${task.noun} in time?`,
        `Select ${field}, then reveal the live delivery estimate or offer window. Leave the current date and time zone visible.`,
        `Frame ${outcome} beside the verified terms. Plan a replacement end card for the moment the offer expires.`);
    case "Seasonal Trend":
      return take(`I’m packing ${task.noun} the night before.`,
        `Set up ${input} on the evening before the occasion. Match-cut the preparation to the same surface the next morning.`,
        `Show ${outcome} in use. Keep the calendar date visible and remove the seasonal cut after the occasion.`);
    case "Identity Callout":
      return take(`Can I do this with one hand?`,
        `Work with ${input} in the advertised setting. Film a one-handed attempt while a second camera follows ${field}.`,
        `Show ${outcome} from both cameras. Retain the moment when a second hand is needed, if it is.`);
    case "Curiosity Gap":
      return take(`Can you predict ${outcome}?`,
        `Show ${input} with ${field} covered. Freeze for a guess, then reveal the original value and change it once.`,
        `Align the two results and uncover ${outcome}. Point to the exact change or keep both results visible if they match.`);
    default:
      // The product demo uses the original action sequence.
      return task;
  }
}


function taskFor(ad, angle) {
  const text = [ad.title, ad.body].filter(Boolean).join(" ").toLowerCase().replace(/\u0307/g, "");
  const specific = SPECIFIC_TESTS.find((item) => item.angle === angle && item.when.test(text));
  if (specific) return specific;
  const task = TASKS.find((item) => item.when.test(text));
  const shopping = /shop now|buy now|order now|satın al|alışveriş yap/i.test(ad.cta);
  const subject = shopping && task?.event !== "paid orders" ? GOODS : task || DEFAULT_TASK;
  return directScene(angle, subject);
}


// Each angle changes the opening argument. The exact task and success event
// come from the captured subject. A and B keep the proof and destination fixed.
const CUTS = {
  "Product Demo": {
    argument: "Let the viewer catch and correct a plausible mistake. A perfect reveal never tests whether they trust the result.",
    action: "Freeze the questionable input under one fingertip. Let the viewer spot the problem before the tap.",
    line: "Would you save that as it is?", check: "starts that reach the correction step"
  },
  "First-Person Story": {
    argument: "Start in the middle of a real decision. Give the creator one constraint to resolve on camera.",
    action: "Open on the creator’s hands and the constraint. Record their first attempt, including the hesitation.",
    line: "I’m using what I already have.", check: "viewers who stay through the first decision"
  },
  "Social Proof": {
    argument: "Trade a crowd count for a reproducible test. Show what two people can check for themselves.",
    action: "Pair two consenting testers at the same starting screen. Reveal their independent takes side by side.",
    line: "Do we get the same result?", check: "visitors who open the example after the split screen"
  },
  "Speed Effort": {
    argument: "Include setup and corrections in the timing. A visible finish line makes a speed claim testable.",
    action: "Start a physical stopwatch at the first touch. Keep it running through every step, without jump cuts.",
    line: "Clock the edits, too.", check: "starts abandoned before saving"
  },
  "Daily Ritual": {
    argument: "Anchor the next action to an ordinary cue. Test whether a restart feels achievable after a missed day.",
    action: "Put yesterday’s screen next to a mug. Tap into today’s view when the mug touches the table.",
    line: "Coffee first. Then one small thing.", check: "activated users who return the following day"
  },
  "Before After": {
    argument: "Replace an elapsed-time claim with a state change that can be inspected in one sitting.",
    action: "Lock the phone in a stand. Use the same crop for the untouched state and the completed state.",
    line: "Same screen. Find the difference.", check: "viewers retained through the state change"
  },
  "Community Belonging": {
    argument: "Make the invitation concrete. A paired challenge gives a new visitor a reason to participate immediately.",
    action: "Pass the same prompt across a split screen. Two creators take a turn, then compare their results.",
    line: "Your turn. Same rules, different answer.", check: "participants completing their own attempt"
  },
  "Curiosity Gap": {
    argument: "Ask for a prediction and resolve it on screen. Give viewers a reason to verify the result themselves.",
    action: "Cover one field with a paper strip. Pause for a guess, then remove the strip on the reveal.",
    line: "Which field will change?", check: "clicks that reach the revealed example"
  },
  "Expert Authority": {
    argument: "Show the check a specialist would perform. Let a viewer repeat it without relying on a title.",
    action: "Frame the presenter’s hands circling the field they would double-check. Only identify verified credentials.",
    line: "Check this before you trust the result.", check: "visitors completing the demonstrated check"
  },
  "Pain Point": {
    argument: "Show the exact point where someone gives up. Test a recovery path that starts on that screen.",
    action: "Freeze the stalled attempt and keep the thumb in frame. Trace the shortest available recovery.",
    line: "Stuck here? Take the next step with me.", check: "starts lost at the previously blocked step"
  },
  "Switcher Comparison": {
    argument: "Run the familiar workaround and the product on identical inputs. Let the viewer count the extra actions.",
    action: "Set the old method on the left and the new flow on the right. Start both together with identical inputs.",
    line: "Same job. Count the steps.", check: "switchers reaching the first result"
  },
  "Outcome Promise": {
    argument: "Shrink the promise to the first useful result a new customer can verify.",
    action: "Show the finished state, rewind to its starting point, then repeat the action at real speed.",
    line: "Can I do this from a blank start?", check: "new visitors who finish the first task"
  },
  "AI Personalization": {
    argument: "Change one input and let the viewer decide whether the output actually responds to it.",
    action: "Highlight a single preference in a fictional example. Keep all other inputs on screen and unchanged.",
    line: "I changed one detail. Watch the result.", check: "visitors reaching the changed output"
  },
  "Free Trial Offer": {
    argument: "Open with what the buyer gets and when payment happens. Test informed intent against discount interest.",
    action: "Put the actual price and included items in frame together. Highlight recurring terms only if applicable.",
    line: "What does the first payment cover?", check: "checkout exits after price disclosure"
  },
  "Money Saver": {
    argument: "Show the full cost of one use case. Treat any claimed saving as unverified until the totals reconcile.",
    action: "Write down two comparable totals for the same period. Keep quantities, fees and recurring charges visible.",
    line: "Add the extras. What’s the total?", check: "visitors who continue after seeing the total"
  },
  "Fear of Loss": {
    argument: "Show what survives an interruption. Make recovery the reason to act.",
    action: "Interrupt the task, close the screen and reopen it. Show exactly what was retained.",
    line: "Did I just lose my progress?", check: "returning users who resume an interrupted task"
  },
  "Identity Callout": {
    argument: "Show a recognizable situation before naming an audience. Test recognition through a real constraint.",
    action: "Frame the everyday setup from the user’s point of view. Leave only one hand free to finish the task.",
    line: "One free hand. Let’s try it.", check: "product views that reach the options shown"
  },
  "Seasonal Trend": {
    argument: "Show the first use on a busy day. Let the calendar explain why the product is relevant now.",
    action: "Turn a paper calendar to the relevant date. Put the first item needed that day on the desk.",
    line: "What needs to be ready the night before?", check: "visitors checking availability for the occasion"
  },
  "Urgency Scarcity": {
    argument: "Help the viewer decide before a real cutoff. Remove the urgency claim if the deadline cannot be verified.",
    action: "Hold the live availability or dispatch date beside the item. Freeze the actual cutoff and time zone only if verified.",
    line: "When would this actually arrive?", check: "exits at the availability or delivery step"
  },
  "Simplicity": {
    argument: "Test how far a new user can get without instructions. Leave the first decision visible.",
    action: "Hand the product to a first-time user without prompting. Record the first action they choose.",
    line: "No walkthrough. Where would you start?", check: "first-time users reaching the result without help"
  }
};

export function briefFor(angle, ad) {
  const task = taskFor(ad, angle);
  const cut = CUTS[angle];
  return { angle, referenceAd: ad.ad_id, hypothesis: cut.argument, hooks: [task.hook, cut.line],
    shots: [cut.action, task.shot, task.proof], cta: task.next, destination: task.target,
    metric: "Cost per " + task.event.replace(/s$/, ""), guardrail: cut.check };
}
