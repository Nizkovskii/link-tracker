const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function createProfileContext() {
  const storage = new Map();
  const element = { addEventListener() {} };
  const settings = { currentUser: 'masha', members: ['masha', 'sergey', 'Маша', 'Сережа'] };
  const names = { masha: 'Маша', sergey: 'Серёжа', 'Сережа': 'Серёжа', 'Серёжа': 'Серёжа', 'Маша': 'Маша' };
  const context = {
    settings,
    memberDisplayName: value => names[value] || value,
    document: { getElementById: () => element },
    localStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value)
    }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'profile.js'), 'utf8'), context);
  return context;
}

test('completed checks are counted once per profile', () => {
  const context = createProfileContext();
  context.recordProfileImageCheck('check-1');
  context.recordProfileImageCheck('check-1');
  context.recordProfileImageCheck('check-2');
  context.settings.currentUser = 'sergey';
  context.recordProfileImageCheck('check-3');
  const counts = context.profileCheckStore();
  assert.equal(counts.masha.count, 2);
  assert.equal(counts.sergey.count, 1);
});

test('legacy names are included when counting saved records', () => {
  const context = createProfileContext();
  assert.deepEqual(Array.from(context.profileAliases()).sort(), ['masha', 'Маша'].sort());
  context.settings.currentUser = 'sergey';
  assert.deepEqual(Array.from(context.profileAliases()).sort(), ['sergey', 'Сережа', 'Серёжа'].sort());
});

test('achievement milestones match each category', () => {
  const context = createProfileContext();
  const levels = vm.runInContext('PROFILE_LEVELS', context);
  assert.deepEqual(Array.from(levels.links), [1, 10, 50, 100]);
  assert.deepEqual(Array.from(levels.images), [1, 100, 500, 5000]);
  assert.deepEqual(Array.from(levels.checks), [1, 100, 500, 2500, 10000]);
  for (const milestones of Object.values(levels)) {
    assert.ok(milestones.every((n, i) => n > (milestones[i - 1] || 0)));
  }
});
