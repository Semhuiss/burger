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
    tasks: {},
    history: [],
    completedTasks: [],
    cookingIdeas: [],
    stats: {
      [process.env.USER1_ID]: { xp: 0, level: 1, completedCount: 0, streak: 0, lastCompletedDate: null, achievements: [] },
      [process.env.USER2_ID]: { xp: 0, level: 1, completedCount: 0, streak: 0, lastCompletedDate: null, achievements: [] },
    },
  };
}

let appData = loadData();

// Инициализация stats если нет
if (!appData.stats) {
  appData.stats = {
    [process.env.USER1_ID]: { xp: 0, level: 1, completedCount: 0, streak: 0, lastCompletedDate: null, achievements: [] },
    [process.env.USER2_ID]: { xp: 0, level: 1, completedCount: 0, streak: 0, lastCompletedDate: null, achievements: [] },
  };
  saveData(appData);
}

if (!appData.completedTasks) {
  appData.completedTasks = [];
  saveData(appData);
}

// ============ КАТЕГОРИИ ЗАДАНИЙ ============

const TASK_CATEGORIES = {
  '🧹 Уборка': {
    icon: '🧹',
    xp: 15,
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
    xp: 10,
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
    xp: 20,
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
    xp: 12,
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
    xp: 8,
    tasks: [
      'Покормить питомца',
      'Помыть миски питомца',
      'Убрать за питомцем',
      'Погулять с питомцем',
    ],
  },
  '🍳 Готовка': {
    icon: '🍳',
    xp: 25,
    tasks: [
      'Приготовить завтрак',
      'Приготовить обед',
      'Приготовить ужин',
      'Приготовить десерт',
      'Приготовить перекус',
      'Испечь что-то',
      'Сделать салат',
      'Сварить суп',
      'Приготовить гарнир',
      'Сделать смузи/напиток',
    ],
  },
  '🔧 Другое': {
    icon: '🔧',
    xp: 10,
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

// ============ ИГРОВАЯ СИСТЕМА ============

const LEVELS = [
  { level: 1, title: '🌱 Новичок', xpNeeded: 0 },
  { level: 2, title: '🏠 Помощник', xpNeeded: 50 },
  { level: 3, title: '⚡ Активист', xpNeeded: 120 },
  { level: 4, title: '🔥 Мастер быта', xpNeeded: 250 },
  { level: 5, title: '💎 Легенда дома', xpNeeded: 500 },
  { level: 6, title: '👑 Повелитель чистоты', xpNeeded: 800 },
  { level: 7, title: '🌟 Божество порядка', xpNeeded: 1200 },
];

const ACHIEVEMENTS = {
  first_task: { name: '🎯 Первое задание', desc: 'Выполни первое задание', condition: (stats) => stats.completedCount >= 1 },
  ten_tasks: { name: '🔟 Десяточка', desc: 'Выполни 10 заданий', condition: (stats) => stats.completedCount >= 10 },
  twenty_five: { name: '🏅 Четвертак', desc: 'Выполни 25 заданий', condition: (stats) => stats.completedCount >= 25 },
  fifty_tasks: { name: '🏆 Полтинник', desc: 'Выполни 50 заданий', condition: (stats) => stats.completedCount >= 50 },
  hundred_tasks: { name: '💯 Сотня', desc: 'Выполни 100 заданий', condition: (stats) => stats.completedCount >= 100 },
  streak_3: { name: '🔥 Серия x3', desc: 'Выполняй задания 3 дня подряд', condition: (stats) => stats.streak >= 3 },
  streak_7: { name: '⚡ Неделя мощи', desc: 'Выполняй задания 7 дней подряд', condition: (stats) => stats.streak >= 7 },
  streak_30: { name: '🌟 Месяц легенд', desc: 'Выполняй задания 30 дней подряд', condition: (stats) => stats.streak >= 30 },
  cook_master: { name: '🍳 Шеф-повар', desc: 'Выполни 10 заданий по готовке', condition: (stats) => (stats.cookingCount || 0) >= 10 },
  clean_freak: { name: '🧹 Чистюля', desc: 'Выполни 15 заданий по уборке', condition: (stats) => (stats.cleaningCount || 0) >= 15 },
  level_3: { name: '⚡ Активист', desc: 'Достигни 3 уровня', condition: (stats) => stats.level >= 3 },
  level_5: { name: '💎 Легенда', desc: 'Достигни 5 уровня', condition: (stats) => stats.level >= 5 },
};

function getLevel(xp) {
  let currentLevel = LEVELS[0];
  let nextLevel = LEVELS[1];

  for (let i = LEVELS.length - 1; i >= 0; i--) {
    if (xp >= LEVELS[i].xpNeeded) {
      currentLevel = LEVELS[i];
      nextLevel = LEVELS[i + 1] || null;
      break;
    }
  }

  return { currentLevel, nextLevel };
}

function getXPBar(xp, nextLevelXP, currentLevelXP) {
  const progress = nextLevelXP ? (xp - currentLevelXP) / (nextLevelXP - currentLevelXP) : 1;
  const filled = Math.round(progress * 10);
  const empty = 10 - filled;
  return '█'.repeat(filled) + '░'.repeat(empty);
}

function checkAndAwardAchievements(userId) {
  const stats = appData.stats[userId];
  if (!stats) return [];

  const newAchievements = [];

  for (const [key, achievement] of Object.entries(ACHIEVEMENTS)) {
    if (!stats.achievements.includes(key) && achievement.condition(stats)) {
      stats.achievements.push(key);
      newAchievements.push(achievement);
    }
  }

  if (newAchievements.length > 0) {
    saveData(appData);
  }

  return newAchievements;
}

function completeTask(taskIndex, userId) {
  const today = new Date().toISOString().split('T')[0];
  if (appData.tasks[today] && appData.tasks[today][taskIndex]) {
    const task = appData.tasks[today][taskIndex];
    task.status = 'completed';
    task.completedBy = userId;
    task.completedAt = new Date().toISOString();

    // Добавляем в completedTasks
    appData.completedTasks.push({ ...task });

    // Начисляем XP
    const category = TASK_CATEGORIES[task.category];
    const xpEarned = category ? category.xp : 10;

    const stats = appData.stats[userId];
    if (stats) {
      stats.xp += xpEarned;
      stats.completedCount += 1;

      // Обновляем серию
      const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
      if (stats.lastCompletedDate === yesterday) {
        stats.streak += 1;
      } else if (stats.lastCompletedDate !== today) {
        stats.streak = 1;
      }
      stats.lastCompletedDate = today;

      // Считаем по категориям
      if (task.category === '🍳 Готовка') {
        stats.cookingCount = (stats.cookingCount || 0) + 1;
      }
      if (task.category === '🧹 Уборка') {
        stats.cleaningCount = (stats.cleaningCount || 0) + 1;
      }

      // Обновляем уровень
      const { currentLevel } = getLevel(stats.xp);
      stats.level = currentLevel.level;
    }

    saveData(appData);

    return { task, xpEarned };
  }
  return null;
}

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
      ['❌ Отменить задание', '✅ Выполнено'],
      ['📊 Статистика'],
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

function assignTask(taskName, category) {
  const users = Object.values(USERS);
  const assignedTo = users[Math.floor(Math.random() * users.length)];
  const today = new Date().toISOString().split('T')[0];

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

function cancelTask(taskIndex) {
  const today = new Date().toISOString().split('T')[0];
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

function getTodayTasks() {
  const today = new Date().toISOString().split('T')[0];
  return appData.tasks[today] || [];
}

function getActiveTasks() {
  return getTodayTasks().filter(t => t.status === 'active');
}

// ============ AI ГЕНЕРАЦИЯ БЛЮД ============

async function generateMealIdea(mealType, ingredients, preferences) {
  if (!openai) {
    return '⚠️ AI не подключён. Добавьте OPENAI_API_KEY в .env файл для генерации идей блюд.';
  }

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

  const prompt = `Ты — кулинарный помощник. Предложи 3-5 РАЗНЫХ идей блюд на основе следующих параметров:

Тип приёма пищи: ${mealType}
Выбранные ингредиенты: ${ingredients.join(', ')}
${preferences ? `Дополнительные предпочтения: ${preferences}` : ''}

ВАЖНО: Не нужно объединять все ингредиенты в одно блюдо! Каждое блюдо должно использовать лишь часть выбранных ингредиентов. Например, если выбраны курица, индейка и говядина — это должны быть 3 разных блюда: одно из курицы, другое из индейки, третье из говядины.

Ответь в формате (для каждого блюда):
🍽️ **Название блюда**
Краткое описание (1-2 предложения, без рецепта)
💡 Совет: один короткий совет по приготовлению

Раздели блюда пустой строкой. Отвечай на русском языке. Будь креативным!`;

  try {
    const completion = await openai.chat.completions.create({
      model: model,
      messages: [
        { role: 'system', content: 'Ты — креативный кулинарный помощник. Предлагаешь идеи блюд без подробных рецептов. Отвечаешь на русском языке. Каждое блюдо — отдельная идея, не объединяй все ингредиенты в одно блюдо.' },
        { role: 'user', content: prompt }
      ],
      max_tokens: 800,
      temperature: 0.9,
    });

    return completion.choices[0].message.content;
  } catch (error) {
    console.error('❌ Ошибка AI:');
    console.error('  Сообщение:', error.message);
    if (error.status) console.error('  Статус:', error.status);
    if (error.error) console.error('  Детали:', JSON.stringify(error.error));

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

// ============ СТАТИСТИКА ============

function getStatsMessage(userId) {
  const users = Object.values(USERS);
  let msg = '📊 *ИГРОВАЯ СТАТИСТИКА* 📊\n\n';
  msg += '═══════════════════════\n\n';

  for (const user of users) {
    const stats = appData.stats[user.id] || { xp: 0, level: 1, completedCount: 0, streak: 0, achievements: [] };
    const { currentLevel, nextLevel } = getLevel(stats.xp);
    const isYou = user.id == userId;
    const marker = isYou ? ' 👈 ТЫ' : '';

    msg += `${currentLevel.title}${marker}\n`;
    msg += `👤 *${user.name}*\n`;
    msg += `⭐ Уровень: ${stats.level}\n`;
    msg += `✨ XP: ${stats.xp}`;

    if (nextLevel) {
      const bar = getXPBar(stats.xp, nextLevel.xpNeeded, currentLevel.xpNeeded);
      msg += `/${nextLevel.xpNeeded}\n`;
      msg += `${bar}\n`;
    } else {
      msg += ' (MAX)\n';
    }

    msg += `📝 Выполнено заданий: ${stats.completedCount}\n`;
    msg += `🔥 Серия дней: ${stats.streak}\n`;
    msg += `🏅 Достижений: ${stats.achievements.length}/${Object.keys(ACHIEVEMENTS).length}\n`;
    msg += '\n───────────────────────\n\n';
  }

  // Таблица лидеров
  msg += '🏆 *ТАБЛИЦА ЛИДЕРОВ:*\n\n';
  const sortedUsers = users.sort((a, b) => {
    const statsA = appData.stats[a.id] || { xp: 0 };
    const statsB = appData.stats[b.id] || { xp: 0 };
    return statsB.xp - statsA.xp;
  });

  sortedUsers.forEach((user, idx) => {
    const stats = appData.stats[user.id] || { xp: 0, completedCount: 0 };
    const medal = idx === 0 ? '🥇' : '🥈';
    msg += `${medal} ${user.name}: ${stats.xp} XP (${stats.completedCount} заданий)\n`;
  });

  msg += '\n═══════════════════════\n';

  return msg;
}

function getAchievementsMessage(userId) {
  const stats = appData.stats[userId] || { achievements: [] };
  let msg = '🏅 *ДОСТИЖЕНИЯ*\n\n';

  for (const [key, achievement] of Object.entries(ACHIEVEMENTS)) {
    const unlocked = stats.achievements.includes(key);
    const icon = unlocked ? '✅' : '🔒';
    const name = unlocked ? achievement.name : '???';
    const desc = unlocked ? achievement.desc : 'Ещё не получено';
    msg += `${icon} *${name}*\n   ${desc}\n\n`;
  }

  return msg;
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
  if (text === '/start' || text === '◀️ Назад' || text === '🏠 Главное меню') {
    setUserState(chatId, { menu: 'main' });
    bot.sendMessage(chatId,
      `🏠 *Главное меню*\n\nПривет, ${userName}! 👋\n\nВыбери действие:`,
      { parse_mode: 'Markdown', reply_markup: getMainMenu() }
    );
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
      `${TASK_CATEGORIES[text].icon} *${text}*\n\n💫 XP за выполнение: *${TASK_CATEGORIES[text].xp}*\n\nВыбери конкретное задание:`,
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
      const category = TASK_CATEGORIES[state.category];
      bot.sendMessage(chatId,
        `🎲 *Задание распределено!*\n\n` +
        `📋 Задание: *${text}*\n` +
        `📂 Категория: ${state.category}\n` +
        `👤 Выполняет: *${task.assignedToName}* ${statusEmoji}\n` +
        `💫 XP за выполнение: *${category.xp}*\n\n` +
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
        const category = TASK_CATEGORIES[task.category];
        const xp = category ? category.xp : 10;
        msg += `${idx + 1}. ${task.category}\n   📝 ${task.task}\n   👤 ${task.assignedToName}${marker}\n   💫 ${xp} XP\n\n`;
      });
      bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getMainMenu() });
    }
    return;
  }

  // === ИСТОРИЯ ===
  if (text === '📜 История') {
    const today = new Date().toISOString().split('T')[0];
    const todayHistory = appData.history.filter(h => h.date === today);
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
        const today = new Date().toISOString().split('T')[0];
        const allToday = appData.tasks[today] || [];
        const taskToCancel = activeTasks[num - 1];
        const realIndex = allToday.findIndex(t =>
          t.task === taskToCancel.task && t.assignedTo === taskToCancel.assignedTo && t.status === 'active'
        );

        if (realIndex !== -1) {
          cancelTask(realIndex);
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

  // === ВЫПОЛНЕНО ===
  if (text === '✅ Выполнено') {
    const activeTasks = getActiveTasks();
    if (activeTasks.length === 0) {
      bot.sendMessage(chatId,
        '📋 Нет активных заданий! Распредели задания сначала 🎲',
        { reply_markup: getMainMenu() }
      );
      return;
    }

    // Показываем только задания, назначенные этому пользователю
    const myTasks = activeTasks.filter(t => t.assignedTo == userId);
    if (myTasks.length === 0) {
      bot.sendMessage(chatId,
        '🤷 У тебя нет заданий на сегодня! Может, поможешь другому? 😊',
        { reply_markup: getMainMenu() }
      );
      return;
    }

    setUserState(chatId, { menu: 'complete' });
    let msg = '✅ *Какое задание выполнено?*\n\nВыбери номер:\n\n';
    myTasks.forEach((task, idx) => {
      const category = TASK_CATEGORIES[task.category];
      const xp = category ? category.xp : 10;
      msg += `${idx + 1}. ${task.task} 💫 ${xp} XP\n`;
    });
    msg += '\nНапиши номер задания:';
    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getBackButton() });
    return;
  }

  // Обработка выполнения задания
  if (state.menu === 'complete') {
    const num = parseInt(text);
    if (!isNaN(num) && num > 0) {
      const activeTasks = getActiveTasks();
      const myTasks = activeTasks.filter(t => t.assignedTo == userId);

      if (num <= myTasks.length) {
        const taskToComplete = myTasks[num - 1];
        const today = new Date().toISOString().split('T')[0];
        const allToday = appData.tasks[today] || [];
        const realIndex = allToday.findIndex(t =>
          t.task === taskToComplete.task && t.assignedTo === taskToComplete.assignedTo && t.status === 'active'
        );

        if (realIndex !== -1) {
          const result = completeTask(realIndex, userId);
          if (result) {
            const { task, xpEarned } = result;
            const stats = appData.stats[userId];
            const { currentLevel, nextLevel } = getLevel(stats.xp);

            // Проверяем новые достижения
            const newAchievements = checkAndAwardAchievements(userId);

            let responseMsg = `🎉 *Задание выполнено!*\n\n` +
              `📝 ${task.task}\n` +
              `💫 Получено: *+${xpEarned} XP*\n` +
              `⭐ Уровень: ${stats.level} — ${currentLevel.title}\n`;

            if (nextLevel) {
              const bar = getXPBar(stats.xp, nextLevel.xpNeeded, currentLevel.xpNeeded);
              responseMsg += `${bar} ${stats.xp}/${nextLevel.xpNeeded}\n`;
            }

            responseMsg += `\n🔥 Серия: ${stats.streak} дн.\n`;
            responseMsg += `📝 Всего выполнено: ${stats.completedCount}\n`;

            // Показываем новые достижения
            if (newAchievements.length > 0) {
              responseMsg += `\n🏅 *НОВЫЕ ДОСТИЖЕНИЯ:*\n`;
              for (const ach of newAchievements) {
                responseMsg += `  ${ach.name} — ${ach.desc}\n`;
              }
            }

            setUserState(chatId, { menu: 'main' });
            bot.sendMessage(chatId, responseMsg, { parse_mode: 'Markdown', reply_markup: getMainMenu() });
            return;
          }
        }
      }
    }
    bot.sendMessage(chatId, '❌ Неверный номер. Попробуй ещё раз или нажми "Назад".');
    return;
  }

  // === СТАТИСТИКА ===
  if (text === '📊 Статистика') {
    setUserState(chatId, { menu: 'stats' });
    const statsMsg = getStatsMessage(userId);
    bot.sendMessage(chatId, statsMsg, {
      parse_mode: 'Markdown',
      reply_markup: {
        keyboard: [['🏅 Достижения'], ['◀️ Назад']],
        resize_keyboard: true,
      }
    });
    return;
  }

  // === ДОСТИЖЕНИЯ ===
  if (text === '🏅 Достижения') {
    const achMsg = getAchievementsMessage(userId);
    bot.sendMessage(chatId, achMsg, {
      parse_mode: 'Markdown',
      reply_markup: {
        keyboard: [['📊 Статистика'], ['◀️ Назад']],
        resize_keyboard: true,
      }
    });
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

      bot.sendMessage(chatId, '🤖 Генерирую идеи блюд...');

      const idea = await generateMealIdea(state.mealType, selected);
      setUserState(chatId, { menu: 'main' });

      bot.sendMessage(chatId,
        `🍳 *Идеи блюд для ${state.mealType}:*\n\n${idea}\n\n_Ингредиенты: ${selected.join(', ')}_`,
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
      return;
    }
  }

  // === НАЗАД из групп ингредиентов ===
  if (state.menu === 'ingredient_groups' && text === '✅ Сгенерировать идею') {
    const selected = state.selectedIngredients || [];
    if (selected.length === 0) {
      bot.sendMessage(chatId, '⚠️ Выбери хотя бы один ингредиент! Нажми на группу и выбери продукты.');
      return;
    }

    bot.sendMessage(chatId, '🤖 Генерирую идеи блюд...');
    const idea = await generateMealIdea(state.mealType, selected);
    setUserState(chatId, { menu: 'main' });

    bot.sendMessage(chatId,
      `🍳 *Идеи блюд для ${state.mealType}:*\n\n${idea}\n\n_Ингредиенты: ${selected.join(', ')}_`,
      { parse_mode: 'Markdown', reply_markup: getMainMenu() }
    );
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
