import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { availableActions } from '../supabase/functions/_shared/request-policy.ts';
import { reads, writes } from './demo-api.mjs';
import * as data from './demo-data.mjs';
import { root } from './shell.mjs';

// `npm run demo` answers the app from invented data. These tests hold those
// answers to the same `Api` interface as the real backend, so an operation or
// field added there cannot be forgotten in the demo.
const TYPES = path.join(root, 'shared/types.d.ts');
const ANSWERS = path.join(root, 'shared/demo-answers.ts'); // exists in memory only

const month = new Date();
const READ_ARGS = {
    listRosters: [1],
    listInventoryRequests: [1],
    listProgramRequests: [1],
    getInventoryRequest: [data.inventoryRequests[0].Id],
    getProgramRequest: [data.programRequests[0].Id],
    getAvailablePlaces: [data.programRequests[0].Id, []],
    getCalendarMonth: [month.getFullYear(), month.getMonth() + 1],
};

const apiNames = (() => {
    const source = ts.sys.readFile(TYPES);
    const file = ts.createSourceFile(TYPES, source, ts.ScriptTarget.ES2022);
    const api = file.statements.find((s) => ts.isInterfaceDeclaration(s) && s.name.text === 'Api');
    return api.members.map((member) => member.name.text);
})();

// Type-checks each [operation, answer] as if it were written out in the source,
// which reports missing fields, wrong types and fields the type does not have.
function typeErrors(answers) {
    const source = answers
        .map(
            ([name, answer], i) =>
                `const a${i}: ReturnType<Api['${name}']> = ${JSON.stringify(answer)};`,
        )
        .join('\n');
    const options = { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022 };
    const host = ts.createCompilerHost(options);
    const { getSourceFile, fileExists } = host;
    host.fileExists = (file) => path.resolve(file) === ANSWERS || fileExists(file);
    host.getSourceFile = (file, ...rest) =>
        path.resolve(file) === ANSWERS
            ? ts.createSourceFile(file, source, ts.ScriptTarget.ES2022)
            : getSourceFile(file, ...rest);
    const program = ts.createProgram([TYPES, ANSWERS], options, host);
    return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
        const line = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start).line;
        const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
        return `${answers[line]?.[0]}: ${message}`;
    });
}

test('the demo answers every read operation, and only operations that exist', () => {
    const expected = apiNames.filter((name) => /^(whoAmI$|get|list)/.test(name));
    assert.ok(expected.length > 0);
    assert.deepEqual(
        expected.filter((name) => !Object.hasOwn(reads, name)),
        [],
        'reads missing from build-tools/demo-api.mjs',
    );
    assert.deepEqual(
        [...Object.keys(reads), ...Object.keys(writes)].filter((name) => !apiNames.includes(name)),
        [],
        'demo operations that are not part of the Api interface',
    );
});

test('demo reads return the fields the app expects', () => {
    const answers = Object.entries(reads).map(([name, read]) => {
        const answer = read(...(READ_ARGS[name] ?? []));
        assert.notEqual(answer, undefined, `${name} returned nothing; does it need READ_ARGS?`);
        // An empty list would pass the type check without checking any field.
        const list = Array.isArray(answer) ? answer : answer.items;
        if (list) assert.ok(list.length > 0, `${name} returned an empty list`);
        return [name, answer];
    });
    assert.deepEqual(typeErrors(answers), []);
});

test('a demo request can be created, filled in and returned like any other', () => {
    const shared = {
        userId: data.me.Email,
        departmentId: data.departments[0].Id,
        leadEmail: data.me.Email,
    };
    const program = {
        ...shared,
        name: 'New program',
        language: 'English',
        type: 'Workshop',
        placeId: '',
        sessions: [],
    };
    const inventory = {
        ...shared,
        name: 'New shoot',
        startDate: '2030-01-01',
        endDate: '2030-01-02',
        items: [],
        imageId: '',
    };
    const newProgram = writes.createProgramRequest(program);
    const newInventory = writes.createInventoryRequest(inventory);
    assert.equal(newProgram.Status, 'draft');
    assert.deepEqual(typeErrors([['createProgramRequest', newProgram]]), []);
    assert.deepEqual(typeErrors([['createInventoryRequest', newInventory]]), []);

    const filledProgram = writes.updateProgramRequest(newProgram.Id, {
        ...program,
        placeId: data.places[0].Id,
        sessions: [
            {
                name: '',
                type: 'Main session',
                startDateTime: '2030-01-01T13:00:00.000Z',
                endDateTime: '2030-01-01T14:00:00.000Z',
            },
        ],
    });
    const [type] = data.inventoryTypes;
    const filledInventory = writes.updateInventoryRequest(newInventory.Id, {
        ...inventory,
        items: [{ inventoryTypeId: type.Id, quantity: 2, labelIds: [type.labels[0].Id] }],
    });
    assert.equal(reads.getProgramRequest(newProgram.Id), filledProgram);
    assert.equal(filledProgram.placeName, data.places[0].Name);
    assert.equal(filledProgram.sessionStart, '2030-01-01T13:00:00.000Z');
    assert.equal(filledInventory.items[0].labels.length, 1);
    assert.deepEqual(typeErrors([['updateProgramRequest', filledProgram]]), []);
    assert.deepEqual(typeErrors([['updateInventoryRequest', filledInventory]]), []);

    // Issuing takes the equipment out of stock; closing puts it back.
    const stock = type.availableQuantity;
    writes.performInventoryRequestAction(newInventory.Id, 'issue', '');
    assert.equal(type.availableQuantity, stock - 2);
    writes.performInventoryRequestAction(newInventory.Id, 'close', '');
    assert.equal(type.availableQuantity, stock);
});

test('demo workflow actions, comments and view settings return valid results', () => {
    const answers = [
        ['addComment', writes.addComment(data.programRequests[0].Id, 'Hello')],
        ['updateHomeContent', writes.updateHomeContent({ hiddenViews: [] })],
    ];
    for (const [kind, operation, requests, statuses] of [
        [
            'inventory',
            'performInventoryRequestAction',
            data.inventoryRequests,
            ['draft', 'submitted', 'rejected', 'issued', 'cancelled', 'closed'],
        ],
        [
            'program',
            'performProgramRequestAction',
            data.programRequests,
            ['draft', 'submitted', 'approved', 'rejected', 'cancelled'],
        ],
    ]) {
        const [request] = requests;
        for (const status of statuses) {
            const actions = availableActions(kind, { status, isParty: true, role: 'admin' });
            for (const action of actions) {
                request.Status = status;
                const result = writes[operation](request.Id, action, '');
                assert.notEqual(result, undefined, `${kind}: the demo cannot ${action}`);
                assert.equal(request.Status, result);
                answers.push([operation, result]);
            }
        }
    }
    assert.deepEqual(typeErrors(answers), []);
});
