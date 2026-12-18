require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const path = require('path');
const OpenAI = require('openai');

// ============ КОНФИГУРАЦИЯ ============

const BOT_TOKEN = process.env.BOT_TOKEN;
const USERS = {
  [process.env.USER1_ID]: { name: process.env.USER1_NAME || 'Игрок 1', id: process.env.USER1_ID },
  [process.env.USER2_ID]: { name: process.env.USER2_NAME || 'Игрок 2', id: process.env.USER2_ID },
};

const ALLOWED_IDS = Object.keys(USERS).map(Number);

// Инициализация бота
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// Инициализация OpenAI (для генерации блюд)
let openai = null;
if (process.env.OPENAI_API_KEY) {
  // Строим baseURL для Cloudflare Workers AI
  // Приоритет: если есть CLOUDFLARE_ACCOUNT_ID — строим URL сами
  let baseURL;
  if (process.env.CLOUDFLARE_ACCOUNT_ID) {
    baseURL = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1`;
  } else if (process.env.OPENAI_BASE_URL) {
    baseURL = process.env.OPENAI_BASE_URL;
  }

  console.log('🤖 AI инициализирован');
  console.log('📍 baseURL:', baseURL);
  console.log('📦 model:', process.env.OPENAI_MODEL || '@cf/meta/llama-3.1-8b-instruct');

  openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: baseURL,
  });
} else {
  console.log('⚠️ OPENAI_API_KEY не задан — AI генерация блюд недоступна');
}

// ============ ХРАНИЛИЩЕ ДАННЫХ ============

const DATA_FILE = path.join(__dirname, 'data.json');

// Дата (YYYY-MM-DD) по московскому времени, независимо от часового пояса сервера
function getToday(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    }
  } catch (e) {
    console.error('Ошибка загрузки данных:', e);
  }
  return getDefaultData();
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function getDefaultData() {
  return {
    tasks: {}, // текущие задания
    history: [], // история заданий
    cookingIdeas: [], // последние идеи блюд
  };
}

let appData = loadData();

// ============ КАТЕГОРИИ ЗАДАНИЙ ============

const TASK_CATEGORIES = {
  '🧹 Уборка': {
    icon: '🧹',
    tasks: [
      'Уборка в ванной',
      'Уборка на кухне',
      'Пропылесосить квартиру',
      'Помыть полы',
      'Вытереть пыль',
      'Уборка в спальне',
      'Уборка в гостиной',
      'Помыть окна',
      'Разобрать шкаф',
      'Убрать балкон',
    ],
  },
  '🍽️ Посуда': {
    icon: '🍽️',
    tasks: [
      'Помыть посуду',
      'Разгрузить посудомойку',
      'Загрузить посудомойку',
      'Помыть кастрюли',
      'Протереть стол на кухне',
    ],
  },
  '🛒 Покупки': {
    icon: '🛒',
    tasks: [
      'Сходить в магазин',
      'Заказать продукты онлайн',
      'Купить бытовую химию',
      'Сходить на рынок',
      'Забрать заказ с доставки',
    ],
  },
  '👕 Стирка': {
    icon: '👕',
    tasks: [
      'Постирать бельё',
      'Развесить бельё',
      'Собрать и сложить бельё',
      'Погладить одежду',
      'Отсортировать бельё для стирки',
    ],
  },
  '🐾 Питомцы': {
    icon: '🐾',
    tasks: [
      'Покормить питомца',
      'Помыть миски питомца',
      'Убрать за питомцем',
      'Погулять с питомцем',
    ],
  },
  '🍳 Готовка': {
    icon: '🍳',
    tasks: [
      'Приготовить завтрак',
      'Приготовить обед',
      'Приготовить ужин',
      'Сделать салат',
      'Приготовить суп',
      'Испечь что-то',
      'Нарезать овощи/фрукты',
      'Приготовить десерт',
    ],
  },
  '🔧 Другое': {
    icon: '🔧',
    tasks: [
      'Вынести мусор',
      'Полить цветы',
      'Починить что-то мелкое',
      'Оплатить счета',
      'Записаться к врачу',
      'Позвонить по важному делу',
    ],
  },
};

// Ингредиенты для готовки
const INGREDIENTS = {
  '🥩 Мясо': ['Курица', 'Индейка', 'Свинина', 'Говядина', 'Баранина', 'Фарш'],
  '🐟 Рыба': ['Лосось', 'Треска', 'Тунец', 'Креветки', 'Мидии', 'Кальмар'],
  '🥬 Овощи': ['Картофель', 'Морковь', 'Лук', 'Перец', 'Томаты', 'Брокколи', 'Цветная капуста', 'Баклажан', 'Цукини', 'Шпинат'],
  '🍚 Гарниры': ['Рис', 'Гречка', 'Макароны', 'Кускус', 'Булгур', 'Киноа', 'Картофель', 'Батат'],
  '🧀 Добавки': ['Сыр', 'Грибы', 'Оливки', 'Авокадо', 'Яйца', 'Сметана', 'Сливки'],
  '🌶️ Специи': ['Острое', 'Сладкое', 'Кислое', 'Солёное', 'Пряное', 'Нежное'],
};

const MEAL_TYPES = ['🌅 Завтрак', '☀️ Обед', '🌙 Ужин'];

// ============ СОСТОЯНИЯ ПОЛЬЗОВАТЕЛЕЙ ============

const userStates = {};

function getUserState(chatId) {
  return userStates[chatId] || { menu: 'main' };
}

function setUserState(chatId, state) {
  userStates[chatId] = state;
}

// ============ КЛАВИАТУРЫ ============

function getMainMenu() {
  return {
    keyboard: [
      ['🎲 Распределить задание'],
      ['📋 Текущие задания', '📜 История'],
      ['🍳 Что приготовить?'],
      ['📊 Статистика'],
    ],
    resize_keyboard: true,
  };
}

function getCurrentTasksKeyboard() {
  return {
    keyboard: [
      ['❌ Отменить задание', '✅ Задание выполнено'],
      ['◀️ Назад'],
    ],
    resize_keyboard: true,
  };
}

function getBackButton() {
  return {
    keyboard: [['◀️ Назад']],
    resize_keyboard: true,
  };
}

function getCategoryKeyboard() {
  const buttons = Object.keys(TASK_CATEGORIES).map(cat => [cat]);
  buttons.push(['◀️ Назад']);
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

function getTaskKeyboard(category) {
  const tasks = TASK_CATEGORIES[category].tasks;
  const buttons = [];
  for (let i = 0; i < tasks.length; i += 2) {
    const row = [tasks[i]];
    if (tasks[i + 1]) row.push(tasks[i + 1]);
    buttons.push(row);
  }
  buttons.push(['◀️ Назад']);
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

function getMealTypeKeyboard() {
  return {
    keyboard: [
      MEAL_TYPES.map(t => [t]).flat().reduce((acc, val, i) => {
        if (i % 3 === 0) acc.push([]);
        acc[acc.length - 1].push(val);
        return acc;
      }, []),
      ['◀️ Назад'],
    ].flat().filter(r => r.length > 0).reduce((acc, val) => {
      if (typeof val === 'string') {
        if (acc.length === 0 || acc[acc.length - 1].length >= 3) acc.push([]);
        acc[acc.length - 1].push(val);
      } else {
        acc.push(val);
      }
      return acc;
    }, []),
    resize_keyboard: true,
  };
}

function getIngredientGroupKeyboard() {
  const buttons = Object.keys(INGREDIENTS).map(g => [g]);
  buttons.push(['✅ Сгенерировать идею', '◀️ Назад']);
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

function getIngredientKeyboard(group) {
  const items = INGREDIENTS[group];
  const buttons = [];
  for (let i = 0; i < items.length; i += 2) {
    const row = [items[i]];
    if (items[i + 1]) row.push(items[i + 1]);
    buttons.push(row);
  }
  buttons.push(['✅ Готово — сгенерировать', '◀️ Назад']);
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

// ============ ЛОГИКА ЗАДАНИЙ ============

// Выбор исполнителя: если несколько заданий подряд (в том числе за разные дни) выпали одному человеку,
// шанс, что следующее снова достанется ему, снижается: серия 1 и 2 — 50%, 3 — 35%, 4 — 20%, 5+ — 5%.
const REPEAT_CHANCE_STEP = 0.15; // на сколько падает шанс за каждое задание подряд, начиная с 3-го
const MIN_REPEAT_CHANCE = 0.05; // ниже этого шанс не опускается

function pickAssignee(users, allTasks) {
  // Считаем, сколько последних заданий подряд выпало одному и тому же человеку
  let lastId = null;
  let streak = 0;
  for (let i = allTasks.length - 1; i >= 0; i--) {
    const id = String(allTasks[i].assignedTo);
    if (lastId === null) {
      lastId = id;
      streak = 1;
    } else if (id === lastId) {
      streak++;
    } else {
      break;
    }
  }

  const lastUser = users.find(u => String(u.id) === lastId);
  if (!lastUser || users.length < 2) {
    return users[Math.floor(Math.random() * users.length)];
  }

  // Шанс повторно выпасть тому же человеку; остальные делят оставшийся шанс поровну
  const repeatChance = Math.max(MIN_REPEAT_CHANCE, 1 / users.length - REPEAT_CHANCE_STEP * Math.max(0, streak - 2));
  if (Math.random() < repeatChance) return lastUser;

  const others = users.filter(u => u !== lastUser);
  return others[Math.floor(Math.random() * others.length)];
}

function assignTask(taskName, category) {
  const users = Object.values(USERS);
  const today = getToday();
  // Все задания в хронологическом порядке (по дням), чтобы серия считалась между днями
  const allTasks = Object.keys(appData.tasks)
    .sort()
    .flatMap(date => appData.tasks[date] || []);
  const assignedTo = pickAssignee(users, allTasks);

  const task = {
    task: taskName,
    category: category,
    assignedTo: assignedTo.id,
    assignedToName: assignedTo.name,
    date: today,
    status: 'active',
    createdAt: new Date().toISOString(),
  };

  appData.tasks[today] = appData.tasks[today] || [];
  appData.tasks[today].push(task);
  saveData(appData);

  return task;
}

function cancelTask(taskIndex, today = getToday()) {
  if (appData.tasks[today] && appData.tasks[today][taskIndex]) {
    appData.tasks[today][taskIndex].status = 'cancelled';
    appData.history.push({
      ...appData.tasks[today][taskIndex],
      cancelledAt: new Date().toISOString(),
    });
    saveData(appData);
    return true;
  }
  return false;
}

function completeTask(taskIndex, today = getToday()) {
  if (appData.tasks[today] && appData.tasks[today][taskIndex]) {
    appData.tasks[today][taskIndex].status = 'completed';
    saveData(appData);
    return true;
  }
  return false;
}

function getTodayTasks() {
  const today = getToday();
  return appData.tasks[today] || [];
}

// Активные задания за все дни: невыполненные не пропадают с наступлением нового дня
function getActiveTasks() {
  const result = [];
  Object.keys(appData.tasks)
    .sort()
    .forEach(date => {
      (appData.tasks[date] || []).forEach(t => {
        if (t.status === 'active') result.push(t);
      });
    });
  return result;
}

function formatShortDate(dateStr) {
  const [, m, d] = dateStr.split('-');
  return `${d}.${m}`;
}

// ============ AI ГЕНЕРАЦИЯ БЛЮД ============

async function generateMealIdea(mealType, ingredients, preferences, previousDishes = []) {
  if (!openai) {
    return '⚠️ AI не подключён. Добавьте OPENAI_API_KEY в .env файл для генерации идей блюд.';
  }

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

  const prompt = `Ты — кулинарный помощник. Предложи 3 РАЗНЫЕ идеи блюд на основе следующих параметров:

Тип приёма пищи: ${mealType}
Ингредиенты, которые есть: ${ingredients.join(', ')}
${preferences ? `Дополнительные предпочтения: ${preferences}` : ''}

Правила:
- Это только идеи, без рецептов: у каждого блюда название и 1-2 предложения описания.
- Необязательно использовать все ингредиенты: в каждом блюде бери только те, которые хорошо сочетаются (достаточно 1-3 из списка).
- Для полноты блюда можно добавлять другие простые продукты, которых нет в списке.
- Блюда должны заметно отличаться друг от друга (разные кухни или способы приготовления).
${previousDishes.length ? `- Эти блюда уже предлагались, НЕ повторяй их: ${previousDishes.join(', ')}.` : ''}

Ответь строго в формате (для каждого из 3 блюд):
🍽️ **Название блюда**
Краткое описание (1-2 предложения)
🧺 Из твоих: список использованных ингредиентов
➕ Добавить: что ещё нужно (если ничего — эту строку пропусти)

Между блюдами оставь пустую строку. Отвечай на русском языке. Будь креативным!`;

  try {
    const completion = await openai.chat.completions.create({
      model: model,
      messages: [
        { role: 'system', content: 'Ты — креативный кулинарный помощник. Предлагаешь идеи блюд без подробных рецептов. Отвечаешь на русском языке.' },
        { role: 'user', content: prompt }
      ],
      max_tokens: 700,
      temperature: 0.8,
    });

    return completion.choices[0].message.content;
  } catch (error) {
    console.error('❌ Ошибка AI:');
    console.error('  Сообщение:', error.message);
    if (error.status) console.error('  Статус:', error.status);
    if (error.error) console.error('  Детали:', JSON.stringify(error.error));

    // Понятное сообщение пользователю
    if (error.status === 401) {
      return '⚠️ Неверный API ключ Cloudflare. Проверь OPENAI_API_KEY.';
    } else if (error.status === 404) {
      return '⚠️ Модель не найдена. Проверь OPENAI_MODEL и CLOUDFLARE_ACCOUNT_ID.';
    } else if (error.status === 403) {
      return '⚠️ Нет доступа. Проверь что Account ID правильный и у токена есть права на AI.';
    }
    return `⚠️ Ошибка AI: ${error.message || 'неизвестная ошибка'}. Попробуй позже.`;
  }
}

// ============ СТАТИСТИКА И ДОСТИЖЕНИЯ ============
// Правила взяты из README. Всё считается "на лету" из appData.tasks —
// новых данных в data.json не хранится.

// XP за одно выполненное задание зависит от категории
const CATEGORY_XP = {
  '🐾 Питомцы': 8,
  '🍽️ Посуда': 10,
  '🔧 Другое': 10,
  '👕 Стирка': 12,
  '🧹 Уборка': 15,
  '🛒 Покупки': 20,
  '🍳 Готовка': 25,
};
const DEFAULT_TASK_XP = 10;

const LEVELS = [
  { level: 1, title: '🌱 Новичок', xp: 0 },
  { level: 2, title: '🏠 Помощник', xp: 50 },
  { level: 3, title: '⚡ Активист', xp: 120 },
  { level: 4, title: '🔥 Мастер быта', xp: 250 },
  { level: 5, title: '💎 Легенда дома', xp: 500 },
  { level: 6, title: '👑 Повелитель чистоты', xp: 800 },
  { level: 7, title: '🌟 Божество порядка', xp: 1200 },
];

// Экранирование спецсимволов для Markdown (имена игроков могут содержать _ * ` [)
function escMd(s) {
  return String(s).replace(/([_*`\[])/g, '\\$1');
}

function progressBar(value, target, size = 8) {
  const ratio = Math.max(0, Math.min(1, target > 0 ? value / target : 0));
  const filled = Math.round(ratio * size);
  return '▰'.repeat(filled) + '▱'.repeat(size - filled);
}

function dayIndex(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

// Серия дней подряд, в которые игрок выполнил хотя бы одно задание
function calcStreaks(dates) {
  const days = [...new Set(dates)].map(dayIndex).sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let prev = null;
  for (const d of days) {
    run = prev !== null && d === prev + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }

  let current = 0;
  if (days.length) {
    const todayIdx = dayIndex(getToday());
    const last = days[days.length - 1];
    if (last === todayIdx || last === todayIdx - 1) {
      current = 1;
      for (let i = days.length - 2; i >= 0; i--) {
        if (days[i] === days[i + 1] - 1) current++;
        else break;
      }
    }
  }
  return { current, best };
}

function getPlayerStats(userId) {
  const s = {
    assigned: 0,
    completed: 0,
    cancelled: 0,
    active: 0,
    xp: 0,
    byCategory: {},
    completedPerDay: {},
    completedDates: [],
  };

  for (const [date, list] of Object.entries(appData.tasks || {})) {
    for (const t of list) {
      if (String(t.assignedTo) !== String(userId)) continue;
      s.assigned++;
      if (t.status === 'completed') {
        s.completed++;
        s.xp += CATEGORY_XP[t.category] ?? DEFAULT_TASK_XP;
        s.byCategory[t.category] = (s.byCategory[t.category] || 0) + 1;
        s.completedPerDay[date] = (s.completedPerDay[date] || 0) + 1;
        s.completedDates.push(date);
      } else if (t.status === 'cancelled') {
        s.cancelled++;
      } else {
        s.active++;
      }
    }
  }

  const streaks = calcStreaks(s.completedDates);
  s.streak = streaks.current;
  s.bestStreak = streaks.best;
  s.bestDay = Math.max(0, ...Object.values(s.completedPerDay));
  s.categoriesDone = Object.keys(s.byCategory).length;
  s.maxInCategory = Math.max(0, ...Object.values(s.byCategory));

  const topCat = Object.entries(s.byCategory).sort((a, b) => b[1] - a[1])[0];
  s.topCategory = topCat ? topCat[0] : null;

  s.finished = s.completed + s.cancelled;
  s.rate = s.finished > 0 ? Math.round((s.completed / s.finished) * 100) : 0;

  // Уровень по порогам XP
  let idx = 0;
  LEVELS.forEach((l, i) => {
    if (s.xp >= l.xp) idx = i;
  });
  s.level = LEVELS[idx].level;
  s.title = LEVELS[idx].title;
  s.levelStartXp = LEVELS[idx].xp;
  s.nextLevel = LEVELS[idx + 1] || null;

  return s;
}

const ACHIEVEMENTS = [
  { icon: '🎯', name: 'Первое задание', desc: 'Выполни первое задание', target: 1, value: s => s.completed },
  { icon: '🔟', name: 'Десяточка', desc: 'Выполни 10 заданий', target: 10, value: s => s.completed },
  { icon: '🏅', name: 'Четвертак', desc: 'Выполни 25 заданий', target: 25, value: s => s.completed },
  { icon: '🏆', name: 'Полтинник', desc: 'Выполни 50 заданий', target: 50, value: s => s.completed },
  { icon: '💯', name: 'Сотня', desc: 'Выполни 100 заданий', target: 100, value: s => s.completed },
  { icon: '🔥', name: 'Серия x3', desc: 'Выполняй задания 3 дня подряд', target: 3, value: s => s.bestStreak },
  { icon: '⚡', name: 'Неделя мощи', desc: 'Выполняй задания 7 дней подряд', target: 7, value: s => s.bestStreak },
  { icon: '🌟', name: 'Месяц легенд', desc: 'Выполняй задания 30 дней подряд', target: 30, value: s => s.bestStreak },
  { icon: '🍳', name: 'Шеф-повар', desc: 'Выполни 10 заданий по готовке', target: 10, value: s => s.byCategory['🍳 Готовка'] || 0 },
  { icon: '🧹', name: 'Чистюля', desc: 'Выполни 15 заданий по уборке', target: 15, value: s => s.byCategory['🧹 Уборка'] || 0 },
  // «И другие!»
  { icon: '🚀', name: 'Продуктивный день', desc: 'Выполни 3 задания за один день', target: 3, value: s => s.bestDay },
  { icon: '🌈', name: 'Мастер на все руки', desc: 'Выполни задания во всех категориях', target: Object.keys(TASK_CATEGORIES).length, value: s => s.categoriesDone },
  { icon: '🛡️', name: 'Надёжный', desc: '80% заданий выполнено (от 10 завершённых)', target: 80, unit: '%', value: s => (s.finished >= 10 ? s.rate : 0) },
];

function getAchievementProgress(stats) {
  return ACHIEVEMENTS.map(a => {
    const value = Math.min(a.value(stats), a.target);
    return { ...a, current: value, unlocked: value >= a.target };
  });
}

function getStatsKeyboard() {
  return {
    keyboard: [['🏆 Достижения'], ['◀️ Назад']],
    resize_keyboard: true,
  };
}

function getAchievementsKeyboard() {
  return {
    keyboard: [['📊 Статистика'], ['◀️ Назад']],
    resize_keyboard: true,
  };
}

function buildStatsMessage(viewerId) {
  const players = Object.values(USERS).map(p => ({ ...p, stats: getPlayerStats(p.id) }));
  const medals = ['🥇', '🥈', '🥉'];

  let out = '📊 *Статистика*\n\n';

  // Таблица лидеров по XP
  out += '🏆 *Таблица лидеров*\n';
  [...players]
    .sort((a, b) => b.stats.xp - a.stats.xp)
    .forEach((p, i) => {
      out += `${medals[i] || '▫️'} ${escMd(p.name)} — ${p.stats.xp} XP (ур. ${p.stats.level})\n`;
    });
  out += '\n';

  // Сначала тот, кто смотрит, затем остальные
  players.sort((a, b) =>
    String(a.id) === String(viewerId) ? -1 : String(b.id) === String(viewerId) ? 1 : 0
  );

  let teamCompleted = 0;
  players.forEach(p => {
    const s = p.stats;
    const unlocked = getAchievementProgress(s).filter(a => a.unlocked).length;
    teamCompleted += s.completed;
    const you = String(p.id) === String(viewerId) ? ' 👈 ты' : '';

    out += `👤 *${escMd(p.name)}*${you}\n`;
    out += `🎖 Уровень ${s.level} — ${s.title}\n`;
    if (s.nextLevel) {
      out += `✨ XP: ${s.xp} ${progressBar(s.xp - s.levelStartXp, s.nextLevel.xp - s.levelStartXp)} (до ур. ${s.nextLevel.level}: ${s.nextLevel.xp - s.xp})\n`;
    } else {
      out += `✨ XP: ${s.xp} ${progressBar(1, 1)} (максимальный уровень!)\n`;
    }
    out += `📋 Назначено: ${s.assigned}\n`;
    out += `✅ Выполнено: ${s.completed}\n`;
    out += `❌ Отменено: ${s.cancelled}\n`;
    out += `⏳ В процессе: ${s.active}\n`;
    out += `🔥 Серия: ${s.streak} дн. (рекорд: ${s.bestStreak})\n`;
    out += `📂 Любимая категория: ${s.topCategory || '—'}\n`;
    out += `🏅 Достижения: ${unlocked}/${ACHIEVEMENTS.length}\n\n`;
  });

  out += `🤝 *Вместе выполнено:* ${teamCompleted}`;
  return out;
}

function buildAchievementsMessage(viewerId) {
  const stats = getPlayerStats(viewerId);
  const list = getAchievementProgress(stats);
  const unlockedCount = list.filter(a => a.unlocked).length;

  let out = `🏅 *Достижения* — ${unlockedCount}/${list.length}\n\n`;
  list.forEach(a => {
    if (a.unlocked) {
      out += `✅ ${a.icon} *${a.name}*\n   ${a.desc}\n\n`;
    } else {
      const unit = a.unit || '';
      out += `🔒 ${a.icon} *${a.name}*\n   ${a.desc}\n   ${progressBar(a.current, a.target)} ${a.current}${unit}/${a.target}${unit}\n\n`;
    }
  });

  // Сколько достижений у остальных игроков
  Object.values(USERS)
    .filter(p => String(p.id) !== String(viewerId))
    .forEach(p => {
      const n = getAchievementProgress(getPlayerStats(p.id)).filter(a => a.unlocked).length;
      out += `👥 ${escMd(p.name)}: ${n}/${list.length}\n`;
    });

  return out;
}

function getMealResultKeyboard() {
  return {
    keyboard: [
      ['🔄 Другие идеи'],
      ['◀️ Назад', '🏠 Главное меню'],
    ],
    resize_keyboard: true,
  };
}

// Генерирует и отправляет 3 идеи блюд; previousDishes — уже показанные (чтобы не повторялись)
async function sendMealIdeas(chatId, mealType, selected, previousDishes = []) {
  bot.sendMessage(chatId, '🤖 Генерирую идеи блюд...');

  const ideas = await generateMealIdea(mealType, selected, null, previousDishes);

  // Запоминаем названия показанных блюд для кнопки «Другие идеи»
  const names = [...String(ideas).matchAll(/\*\*(.+?)\*\*/g)].map(m => m[1].trim());
  setUserState(chatId, {
    menu: 'meal_result',
    mealType,
    selectedIngredients: selected,
    previousDishes: [...previousDishes, ...names].slice(-15),
  });

  const text =
    `🍳 *Идеи блюд для ${mealType}:*\n\n${ideas}\n\n_Ингредиенты: ${selected.join(', ')}_\n\n` +
    'Ничего не понравилось? Жми «🔄 Другие идеи»';

  try {
    await bot.sendMessage(chatId, text, { parse_mode: 'Markdown', reply_markup: getMealResultKeyboard() });
  } catch (e) {
    // Если AI вернул разметку, которую Telegram не принял — отправляем простым текстом
    await bot.sendMessage(chatId, text.replace(/[*_]/g, ''), { reply_markup: getMealResultKeyboard() });
  }
}

// ============ ОБРАБОТКА СООБЩЕНИЙ ============

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text;

  // Проверка доступа
  if (!ALLOWED_IDS.includes(userId)) {
    bot.sendMessage(chatId, '⛔ У вас нет доступа к этому боту.');
    return;
  }

  const userName = USERS[userId]?.name || msg.from.first_name;
  const state = getUserState(chatId);

  // === ГЛАВНОЕ МЕНЮ ===
  if (text === '/start' || text === '🏠 Главное меню') {
    setUserState(chatId, { menu: 'main' });
    bot.sendMessage(chatId,
      `🏠 *Главное меню*\n\nПривет, ${userName}! 👋\n\nВыбери действие:`,
      { parse_mode: 'Markdown', reply_markup: getMainMenu() }
    );
    return;
  }

  // === КНОПКА «НАЗАД» — на один шаг назад ===
  // (из ингредиентов «Назад» обрабатывается ниже существующим блоком)
  // С экрана идей блюд — к выбору ингредиентов (выбранное сохраняется)
  if (text === '◀️ Назад' && state.menu === 'meal_result') {
    setUserState(chatId, { ...state, menu: 'ingredient_groups', currentGroup: null });
    const selected = state.selectedIngredients || [];
    bot.sendMessage(chatId,
      `🧺 *Выбранные ингредиенты:*\n${selected.length ? selected.join(', ') : '_пока ничего не выбрано_'}\n\nИзмени выбор или сгенерируй идеи снова:`,
      { parse_mode: 'Markdown', reply_markup: getIngredientGroupKeyboard() }
    );
    return;
  }

  if (text === '◀️ Назад' && state.menu !== 'ingredients') {
    const backTo = {
      tasks: '🎲 Распределить задание', // задания -> категории
      cancel: '📋 Текущие задания', // отмена -> текущие задания
      complete: '📋 Текущие задания', // выполнение -> текущие задания
      ingredient_groups: '🍳 Что приготовить?', // группы ингредиентов -> тип приёма пищи
      achievements: '📊 Статистика', // достижения -> статистика
    }[state.menu] || '/start'; // остальные -> главное меню
    bot.emit('message', { ...msg, text: backTo });
    return;
  }

  // === РАСПРЕДЕЛИТЬ ЗАДАНИЕ ===
  if (text === '🎲 Распределить задание') {
    setUserState(chatId, { menu: 'categories' });
    bot.sendMessage(chatId,
      '📂 *Выбери категорию задания:*\n\nНажми на нужную категорию:',
      { parse_mode: 'Markdown', reply_markup: getCategoryKeyboard() }
    );
    return;
  }

  // Проверка выбора категории
  if (state.menu === 'categories' && TASK_CATEGORIES[text]) {
    setUserState(chatId, { menu: 'tasks', category: text });
    bot.sendMessage(chatId,
      `${TASK_CATEGORIES[text].icon} *${text}*\n\nВыбери конкретное задание:`,
      { parse_mode: 'Markdown', reply_markup: getTaskKeyboard(text) }
    );
    return;
  }

  // Выбор конкретного задания
  if (state.menu === 'tasks' && state.category) {
    const tasks = TASK_CATEGORIES[state.category].tasks;
    if (tasks.includes(text)) {
      const task = assignTask(text, state.category);
      setUserState(chatId, { menu: 'main' });

      const statusEmoji = task.assignedTo == userId ? '👈 это ты!' : '👉 это не ты';
      bot.sendMessage(chatId,
        `🎲 *Задание распределено!*\n\n` +
        `📋 Задание: *${text}*\n` +
        `📂 Категория: ${state.category}\n` +
        `👤 Выполняет: *${task.assignedToName}* ${statusEmoji}\n\n` +
        `Удачи! 💪`,
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
      return;
    }
  }

  // === ТЕКУЩИЕ ЗАДАНИЯ ===
  if (text === '📋 Текущие задания') {
    const activeTasks = getActiveTasks();
    setUserState(chatId, { menu: 'main' });

    if (activeTasks.length === 0) {
      bot.sendMessage(chatId,
        '📋 *Текущие задания*\n\n✅ На сегодня заданий нет! Все свободны 🎉',
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
    } else {
      let msg = '📋 *Текущие задания на сегодня:*\n\n';
      activeTasks.forEach((task, idx) => {
        const isYou = task.assignedTo == userId;
        const marker = isYou ? ' 👈 ТЫ' : '';
        const carried = task.date && task.date !== getToday() ? `\n   📅 с ${formatShortDate(task.date)}` : '';
        msg += `${idx + 1}. ${task.category}\n   📝 ${task.task}\n   👤 ${task.assignedToName}${marker}${carried}\n\n`;
      });
      bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getCurrentTasksKeyboard() });
    }
    return;
  }

  // === ИСТОРИЯ ===
  if (text === '📜 История') {
    const today = getToday();
    const todayHistory = appData.history.filter(h =>
      h.date === today || (h.cancelledAt && getToday(new Date(h.cancelledAt)) === today)
    );
    setUserState(chatId, { menu: 'main' });

    if (todayHistory.length === 0) {
      bot.sendMessage(chatId,
        '📜 *История*\n\nПока нет отменённых заданий за сегодня.',
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
    } else {
      let msg = '📜 *Отменённые задания за сегодня:*\n\n';
      todayHistory.forEach((task, idx) => {
        msg += `${idx + 1}. ~~${task.task}~~ (${task.assignedToName})\n`;
      });
      bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getMainMenu() });
    }
    return;
  }

  // === СТАТИСТИКА ===
  if (text === '📊 Статистика') {
    setUserState(chatId, { menu: 'stats' });
    bot.sendMessage(chatId, buildStatsMessage(userId), {
      parse_mode: 'Markdown',
      reply_markup: getStatsKeyboard(),
    });
    return;
  }

  // === ДОСТИЖЕНИЯ (внутри статистики) ===
  if (text === '🏆 Достижения' && (state.menu === 'stats' || state.menu === 'achievements')) {
    setUserState(chatId, { menu: 'achievements' });
    bot.sendMessage(chatId, buildAchievementsMessage(userId), {
      parse_mode: 'Markdown',
      reply_markup: getAchievementsKeyboard(),
    });
    return;
  }

  // === ОТМЕНИТЬ ЗАДАНИЕ ===
  if (text === '❌ Отменить задание') {
    const activeTasks = getActiveTasks();
    if (activeTasks.length === 0) {
      bot.sendMessage(chatId,
        '✅ Нет активных заданий для отмены!',
        { reply_markup: getMainMenu() }
      );
      return;
    }

    setUserState(chatId, { menu: 'cancel' });
    let msg = '❌ *Какое задание отменить?*\n\nВыбери номер:\n\n';
    activeTasks.forEach((task, idx) => {
      const isYou = task.assignedTo == userId;
      const marker = isYou ? ' 👈 ТЫ' : '';
      msg += `${idx + 1}. ${task.task} (${task.assignedToName})${marker}\n`;
    });
    msg += '\nНапиши номер задания:';
    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getBackButton() });
    return;
  }

  // Обработка отмены по номеру
  if (state.menu === 'cancel') {
    const num = parseInt(text);
    if (!isNaN(num) && num > 0) {
      const activeTasks = getActiveTasks();
      if (num <= activeTasks.length) {
        // Находим индекс в общем массиве
        const taskToCancel = activeTasks[num - 1];
        const taskDate = taskToCancel.date || getToday();
        const allToday = appData.tasks[taskDate] || [];
        const realIndex = allToday.findIndex(t =>
          t.task === taskToCancel.task && t.assignedTo === taskToCancel.assignedTo && t.status === 'active'
        );

        if (realIndex !== -1) {
          cancelTask(realIndex, taskDate);
          setUserState(chatId, { menu: 'main' });
          bot.sendMessage(chatId,
            `✅ Задание "*${taskToCancel.task}*" отменено!`,
            { parse_mode: 'Markdown', reply_markup: getMainMenu() }
          );
          return;
        }
      }
    }
    bot.sendMessage(chatId, '❌ Неверный номер. Попробуй ещё раз или нажми "Назад".');
    return;
  }

  // === ЗАДАНИЕ ВЫПОЛНЕНО ===
  if (text === '✅ Задание выполнено') {
    const activeTasks = getActiveTasks();
    if (activeTasks.length === 0) {
      bot.sendMessage(chatId,
        '✅ Нет активных заданий!',
        { reply_markup: getMainMenu() }
      );
      return;
    }

    setUserState(chatId, { menu: 'complete' });
    let msg = '✅ *Какое задание выполнено?*\n\nВыбери номер:\n\n';
    activeTasks.forEach((task, idx) => {
      const isYou = task.assignedTo == userId;
      const marker = isYou ? ' 👈 ТЫ' : '';
      msg += `${idx + 1}. ${task.task} (${task.assignedToName})${marker}\n`;
    });
    msg += '\nНапиши номер задания:';
    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getBackButton() });
    return;
  }

  // Обработка выполнения по номеру
  if (state.menu === 'complete') {
    const num = parseInt(text);
    if (!isNaN(num) && num > 0) {
      const activeTasks = getActiveTasks();
      if (num <= activeTasks.length) {
        const taskToComplete = activeTasks[num - 1];
        const taskDate = taskToComplete.date || getToday();
        const allToday = appData.tasks[taskDate] || [];
        const realIndex = allToday.findIndex(t =>
          t.task === taskToComplete.task && t.assignedTo === taskToComplete.assignedTo && t.status === 'active'
        );

        if (realIndex !== -1) {
          completeTask(realIndex, taskDate);
          setUserState(chatId, { menu: 'main' });
          bot.sendMessage(chatId,
            `🎉 Задание "*${taskToComplete.task}*" выполнено! Молодец! 💪`,
            { parse_mode: 'Markdown', reply_markup: getMainMenu() }
          );
          return;
        }
      }
    }
    bot.sendMessage(chatId, '❌ Неверный номер. Попробуй ещё раз или нажми "Назад".');
    return;
  }

  // === ЧТО ПРИГОТОВИТЬ? ===
  if (text === '🍳 Что приготовить?') {
    setUserState(chatId, { menu: 'meal_type' });
    bot.sendMessage(chatId,
      '🍳 *Что приготовить?*\n\nВыбери тип приёма пищи:',
      { parse_mode: 'Markdown', reply_markup: {
        keyboard: [['🌅 Завтрак', '☀️ Обед', '🌙 Ужин'], ['◀️ Назад']],
        resize_keyboard: true,
      }}
    );
    return;
  }

  // Выбор типа блюда
  if (state.menu === 'meal_type' && MEAL_TYPES.includes(text)) {
    setUserState(chatId, { menu: 'ingredient_groups', mealType: text, selectedIngredients: [] });
    bot.sendMessage(chatId,
      `${text}\n\nТеперь выбери группы ингредиентов, которые хочешь использовать:`,
      { parse_mode: 'Markdown', reply_markup: getIngredientGroupKeyboard() }
    );
    return;
  }

  // Выбор группы ингредиентов
  if (state.menu === 'ingredient_groups' && INGREDIENTS[text]) {
    setUserState(chatId, {
      ...state,
      menu: 'ingredients',
      currentGroup: text
    });
    bot.sendMessage(chatId,
      `${text}\n\nВыбери конкретные ингредиенты (можно несколько):`,
      { parse_mode: 'Markdown', reply_markup: getIngredientKeyboard(text) }
    );
    return;
  }

  // Выбор конкретных ингредиентов
  if (state.menu === 'ingredients' && state.currentGroup) {
    const items = INGREDIENTS[state.currentGroup];

    if (items.includes(text)) {
      const selected = state.selectedIngredients || [];
      if (!selected.includes(text)) {
        selected.push(text);
      }
      setUserState(chatId, { ...state, selectedIngredients: selected });
      bot.sendMessage(chatId,
        `✅ Добавлено: *${text}*\n\nВыбрано: ${selected.join(', ')}\n\nПродолжай выбирать или нажми "Готово — сгенерировать":`,
        { parse_mode: 'Markdown', reply_markup: getIngredientKeyboard(state.currentGroup) }
      );
      return;
    }

    if (text === '✅ Готово — сгенерировать') {
      const selected = state.selectedIngredients || [];
      if (selected.length === 0) {
        bot.sendMessage(chatId, '⚠️ Выбери хотя бы один ингредиент!');
        return;
      }

      // Генерируем идеи блюд
      await sendMealIdeas(chatId, state.mealType, selected);
      return;
    }
  }

  // === ДРУГИЕ ИДЕИ (обновить) ===
  if (text === '🔄 Другие идеи' && state.menu === 'meal_result') {
    await sendMealIdeas(chatId, state.mealType, state.selectedIngredients || [], state.previousDishes || []);
    return;
  }

  // === НАЗАД из групп ингредиентов ===
  if (state.menu === 'ingredient_groups' && text === '✅ Сгенерировать идею') {
    const selected = state.selectedIngredients || [];
    if (selected.length === 0) {
      bot.sendMessage(chatId, '⚠️ Выбери хотя бы один ингредиент! Нажми на группу и выбери продукты.');
      return;
    }

    await sendMealIdeas(chatId, state.mealType, selected);
    return;
  }

  // === НАЗАД из ингредиентов в группы ===
  if (state.menu === 'ingredients' && text === '◀️ Назад') {
    setUserState(chatId, { ...state, menu: 'ingredient_groups', currentGroup: null });
    const selected = state.selectedIngredients || [];
    let msg = '🧺 *Выбранные ингредиенты:*\n';
    if (selected.length > 0) {
      msg += selected.join(', ') + '\n\n';
    } else {
      msg += '_пока ничего не выбрано_\n\n';
    }
    msg += 'Выбери ещё группу или сгенерируй идею:';
    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getIngredientGroupKeyboard() });
    return;
  }

  // === ДЕФОЛТ ===
  // Если ничего не подошло — возвращаем в главное меню
  setUserState(chatId, { menu: 'main' });
  bot.sendMessage(chatId,
    '🤔 Не понял команду. Вот главное меню:',
    { reply_markup: getMainMenu() }
  );
});

// ============ ЗАПУСК ============

console.log('🤖 Бот запущен!');
console.log('👥 Пользователи:', Object.values(USERS).map(u => u.name).join(', '));

bot.on('polling_error', (err) => {
  console.error('Ошибка polling:', err.message);
});
