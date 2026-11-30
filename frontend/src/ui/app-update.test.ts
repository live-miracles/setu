import {
    UPDATE_REMINDER_INTERVAL_MS,
    createUpdateReminder,
    watchForControllerChange,
    type UpdateSource,
} from './app-update';

function assert(condition: boolean, message: string): void {
    if (!condition) throw new Error(message);
}

function fakeSource(controller: unknown) {
    const listeners: Array<() => void> = [];
    const source: UpdateSource & { controller: unknown } = {
        controller,
        addEventListener: (_type, listener) => listeners.push(listener),
    };
    return { source, fire: () => listeners.forEach((listener) => listener()) };
}

export function runAppUpdateAssertions(): void {
    // First install: the worker claims a page that had none. Not an update.
    const first = fakeSource(null);
    let firstCalls = 0;
    watchForControllerChange(first.source, () => firstCalls++);
    first.source.controller = {};
    first.fire();
    assert(firstCalls === 0, 'the first install must not offer a reload');

    // An already-controlled page sees a new worker take over: offer it, once.
    const later = fakeSource({});
    let laterCalls = 0;
    watchForControllerChange(later.source, () => laterCalls++);
    later.fire();
    later.fire();
    assert(laterCalls === 1, 'a worker replacing the old one offers a reload exactly once');

    // Dismissing the prompt only snoozes it for an hour.
    let clock = 1_000;
    const dismissers: Array<() => void> = [];
    const reminder = createUpdateReminder(
        (onDismiss) => dismissers.push(onDismiss),
        () => clock,
    );
    reminder.check();
    assert(dismissers.length === 0, 'an up-to-date page is never reminded');
    reminder.markStale();
    reminder.markStale();
    assert(dismissers.length === 1, 'the prompt is shown once when the page goes stale');
    clock += UPDATE_REMINDER_INTERVAL_MS * 3;
    reminder.check();
    assert(dismissers.length === 1, 'the prompt is not stacked while it is still on screen');
    dismissers[0]();
    clock += UPDATE_REMINDER_INTERVAL_MS - 1;
    reminder.check();
    assert(dismissers.length === 1, 'a dismissed prompt stays away for the full hour');
    clock += 1;
    reminder.check();
    assert(dismissers.length === 2, 'a dismissed prompt comes back after an hour');
    dismissers[1]();
    clock += UPDATE_REMINDER_INTERVAL_MS;
    reminder.check();
    assert(dismissers.length === 3, 'every later dismissal snoozes for another hour');
}
