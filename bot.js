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
    completedTasks: [], // выполненные задания (для статистики и достижений)
  };
}

let appData = loadData();

// Миграция: добавляем completedTasks если нет
if (!appData.completedTasks) {
  appData.completedTasks = [];
  saveData(appData);
}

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
  '🍳 Готовка': {
    icon: '🍳',
    tasks: [
      'Приготовить завтрак',
      'Приготовить обед',
      'Приготовить ужин',
      'Испечь что-то',
      'Приготовить десерт',
      'Сделать салат',
      'Сварить суп',
      'Приготовить гарнир',
      'Нарезать овощи',
      'Приготовить перекус',
      'Сделать смузи',
      'Приготовить напиток',
      'Мариновать мясо',
      'Приготовить соус',
      'Сделать заготовку',
    ],
  },
  '🏋️ Спорт': {
    icon: '🏋️',
    tasks: [
      'Сделать зарядку',
      'Пробежка',
      'Тренировка дома',
      'Прогулка 30 минут',
      'Растяжка',
      'Йога',
      'Отжимания и пресс',
      'Прогулка с собакой',
    ],
  },
  '📚 Учёба': {
    icon: '📚',
    tasks: [
      'Прочитать 30 минут',
      'Посмотреть обучающее видео',
      'Выполнить домашнее задание',
      'Повторить материал',
      'Написать конспект',
      'Решить задачу',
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

// ============ ДОСТИЖЕНИЯ ============

const ACHIEVEMENTS = {
  // Общие достижения по количеству заданий
  first_task: { name: '🌟 Первое дело', desc: 'Получить первое задание', condition: (stats) => stats.total >= 1 },
  ten_tasks: { name: '🔥 На волне', desc: '10 заданий назначено', condition: (stats) => stats.total >= 10 },
  fifty_tasks: { name: '💎 Труженик', desc: '50 заданий назначено', condition: (stats) => stats.total >= 50 },
  hundred_tasks: { name: '🏆 Легенда', desc: '100 заданий назначено', condition: (stats) => stats.total >= 100 },

  // Мастерства по категориям
  cleaning_master: { name: '🧹 Мастер чистоты', desc: '10 заданий по уборке', condition: (stats) => (stats.byCategory['🧹 Уборка'] || 0) >= 10 },
  dish_master: { name: '🍽️ Посудомойщик', desc: '10 заданий по посуде', condition: (stats) => (stats.byCategory['🍽️ Посуда'] || 0) >= 10 },
  shop_master: { name: '🛒 Шопоголик', desc: '10 заданий по покупкам', condition: (stats) => (stats.byCategory['🛒 Покупки'] || 0) >= 10 },
  laundry_master: { name: '👕 Стиральщик', desc: '10 заданий по стирке', condition: (stats) => (stats.byCategory['👕 Стирка'] || 0) >= 10 },
  pet_master: { name: '🐾 Друг животных', desc: '10 заданий по питомцам', condition: (stats) => (stats.byCategory['🐾 Питомцы'] || 0) >= 10 },
  cooking_master: { name: '🍳 Шеф-повар', desc: '10 заданий по готовке', condition: (stats) => (stats.byCategory['🍳 Готовка'] || 0) >= 10 },
  other_master: { name: '🔧 Мастер на все руки', desc: '10 заданий "Другое"', condition: (stats) => (stats.byCategory['🔧 Другое'] || 0) >= 10 },

  // Серия без отмен
  no_cancel_5: { name: '🔥 Разогрев', desc: '5 заданий подряд без отмен', condition: (stats) => stats.streak >= 5 },
  no_cancel_10: { name: '💪 На огне!', desc: '10 заданий подряд без отмен', condition: (stats) => stats.streak >= 10 },
  no_cancel_25: { name: '⚡ Неостановим', desc: '25 заданий подряд без отмен', condition: (stats) => stats.streak >= 25 },

  // Отмены
  cancel_3: { name: '😴 Ленивец', desc: '3 задания отменено', condition: (stats) => stats.cancelled >= 3 },
  cancel_10: { name: '🦥 Саботажник', desc: '10 заданий отменено', condition: (stats) => stats.cancelled >= 10 },

  // Ранги
  rank_beginner: { name: '🥉 Новобранец', desc: '5 заданий выполнено', condition: (stats) => stats.total >= 5 },
  rank_soldier: { name: '🥈 Солдат', desc: '25 заданий выполнено', condition: (stats) => stats.total >= 25 },
  rank_veteran: { name: '🥇 Ветеран', desc: '75 заданий выполнено', condition: (stats) => stats.total >= 75 },
  rank_champion: { name: '👑 Чемпион', desc: '150 заданий выполнено', condition: (stats) => stats.total >= 150 },

  // Выполненные задания
  complete_5: { name: '✅ Пятёрка', desc: '5 заданий выполнено', condition: (stats) => stats.completed >= 5 },
  complete_25: { name: '✅ Двадцатка', desc: '25 заданий выполнено', condition: (stats) => stats.completed >= 25 },
  complete_50: { name: '✅ Полтинник', desc: '50 заданий выполнено', condition: (stats) => stats.completed >= 50 },
  complete_100: { name: '✅ Сотня', desc: '100 заданий выполнено', condition: (stats) => stats.completed >= 100 },

  // Специальные
  all_categories: { name: '🌈 Универсал', desc: 'Выполнить задания во всех категориях', condition: (stats) => {
    const requiredCats = ['🧹 Уборка', '🍽️ Посуда', '🛒 Покупки', '👕 Стирка', '🐾 Питомцы', '🔧 Другое', '🍳 Готовка'];
    return requiredCats.every(cat => (stats.byCategory[cat] || 0) >= 1);
  }},
  perfect_day: { name: '⭐ Идеальный день', desc: '3 задания выполнены за один день', condition: (stats) => stats.maxPerDay >= 3 },
};

function getPlayerStats(userId) {
  const completed = appData.completedTasks.filter(t => t.assignedTo == userId);
  const cancelled = appData.history.filter(h => h.assignedTo == userId);

  const total = completed.length + cancelled.length;
  const byCategory = {};

  completed.forEach(t => {
    byCategory[t.category] = (byCategory[t.category] || 0) + 1;
  });

  // Считаем серию без отмен (подряд выполненных заданий)
  const allUserTasks = [];

  // Собираем из completedTasks и history
  completed.forEach(t => {
    allUserTasks.push({ ...t, type: 'completed' });
  });
  cancelled.forEach(t => {
    allUserTasks.push({ ...t, type: 'cancelled' });
  });

  // Сортируем по дате
  allUserTasks.sort((a, b) => new Date(a.createdAt || a.date) - new Date(b.createdAt || b.date));

  let streak = 0;
  let currentStreak = 0;
  for (const task of allUserTasks) {
    if (task.type === 'completed') {
      currentStreak++;
      streak = Math.max(streak, currentStreak);
    } else {
      currentStreak = 0;
    }
  }

  // Считаем макс заданий за один день
  const tasksByDay = {};
  completed.forEach(t => {
    const day = t.date || (t.createdAt ? t.createdAt.split('T')[0] : '');
    tasksByDay[day] = (tasksByDay[day] || 0) + 1;
  });
  const maxPerDay = Math.max(0, ...Object.values(tasksByDay));

  return {
    total,
    completed: completed.length,
    cancelled: cancelled.length,
    byCategory,
    streak,
    maxPerDay,
  };
}

function getUnlockedAchievements(stats) {
  const unlocked = [];
  for (const [key, achievement] of Object.entries(ACHIEVEMENTS)) {
    if (achievement.condition(stats)) {
      unlocked.push({ key, ...achievement });
    }
  }
  return unlocked;
}

function getLockedAchievements(stats) {
  const locked = [];
  for (const [key, achievement] of Object.entries(ACHIEVEMENTS)) {
    if (!achievement.condition(stats)) {
      locked.push({ key, ...achievement });
    }
  }
  return locked;
}

function markTaskCompleted(taskIndex) {
  const today = new Date().toISOString().split('T')[0];
  if (appData.tasks[today] && appData.tasks[today][taskIndex]) {
    const task = appData.tasks[today][taskIndex];
    task.status = 'completed';
    task.completedAt = new Date().toISOString();
    appData.completedTasks.push({ ...task });
    saveData(appData);
    return true;
  }
  return false;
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
      ['📊 Статистика', '🏅 Достижения'],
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

  const prompt = `Ты — кулинарный помощник. Предложи ОДНУ идею блюда на основе следующих параметров:

Тип приёма пищи: ${mealType}
Выбранные ингредиенты: ${ingredients.join(', ')}
${preferences ? `Дополнительные предпочтения: ${preferences}` : ''}

Ответь в формате:
🍽️ **Название блюда**
Краткое описание (1-2 предложения, без рецепта)
💡 Совет: один короткий совет по приготовлению

Отвечай на русском языке. Будь креативным!`;

  try {
    const completion = await openai.chat.completions.create({
      model: model,
      messages: [
        { role: 'system', content: 'Ты — креативный кулинарный помощник. Предлагаешь идеи блюд без подробных рецептов. Отвечаешь на русском языке.' },
        { role: 'user', content: prompt }
      ],
      max_tokens: 300,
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
        msg += `${idx + 1}. ${task.category}\n   📝 ${task.task}\n   👤 ${task.assignedToName}${marker}\n\n`;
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
        // Находим индекс в общем массиве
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
        '✅ Нет активных заданий для выполнения!',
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
        const today = new Date().toISOString().split('T')[0];
        const allToday = appData.tasks[today] || [];
        const taskToComplete = activeTasks[num - 1];
        const realIndex = allToday.findIndex(t =>
          t.task === taskToComplete.task && t.assignedTo === taskToComplete.assignedTo && t.status === 'active'
        );

        if (realIndex !== -1) {
          markTaskCompleted(realIndex);
          setUserState(chatId, { menu: 'main' });

          // Проверяем новые достижения
          const stats = getPlayerStats(taskToComplete.assignedTo);
          const unlocked = getUnlockedAchievements(stats);
          const prevUnlockedCount = unlocked.length;

          let achievementMsg = '';
          if (unlocked.length > 0) {
            const latest = unlocked[unlocked.length - 1];
            achievementMsg = `\n\n🎉 *Новое достижение!* ${latest.name}\n_${latest.desc}_`;
          }

          bot.sendMessage(chatId,
            `✅ Задание "*${taskToComplete.task}*" выполнено!\n` +
            `👤 *${taskToComplete.assignedToName}* — молодец!${achievementMsg}`,
            { parse_mode: 'Markdown', reply_markup: getMainMenu() }
          );
          return;
        }
      }
    }
    bot.sendMessage(chatId, '❌ Неверный номер. Попробуй ещё раз или нажми "Назад".');
    return;
  }

  // === СТАТИСТИКА ===
  if (text === '📊 Статистика') {
    setUserState(chatId, { menu: 'main' });

    let msg = '📊 *Статистика*\n\n';
    msg += '━━━━━━━━━━━━━━━━━━━━━\n\n';

    for (const user of Object.values(USERS)) {
      const stats = getPlayerStats(user.id);
      const unlocked = getUnlockedAchievements(stats);

      // Ранг
      let rank = '🆕 Стажёр';
      if (stats.total >= 150) rank = '👑 Чемпион';
      else if (stats.total >= 75) rank = '🥇 Ветеран';
      else if (stats.total >= 25) rank = '🥈 Солдат';
      else if (stats.total >= 5) rank = '🥉 Новобранец';

      // Прогресс до следующего ранга
      let progress = '';
      if (stats.total < 5) progress = `(${stats.total}/5 до Новобранца)`;
      else if (stats.total < 25) progress = `(${stats.total}/25 до Солдата)`;
      else if (stats.total < 75) progress = `(${stats.total}/75 до Ветерана)`;
      else if (stats.total < 150) progress = `(${stats.total}/150 до Чемпиона)`;
      else progress = '(MAX)';

      msg += `👤 *${user.name}*\n`;
      msg += `${rank} ${progress}\n`;
      msg += `📈 Заданий: ${stats.total} · ✅ ${stats.completed} · ❌ ${stats.cancelled}\n`;
      msg += `🔥 Серия: ${stats.streak}\n\n`;
    }

    msg += '━━━━━━━━━━━━━━━━━━━━━\n\n';
    msg += '📂 *По категориям:*\n';

    // Собираем все категории всех пользователей
    const allCategories = {};
    for (const user of Object.values(USERS)) {
      const stats = getPlayerStats(user.id);
      for (const [cat, count] of Object.entries(stats.byCategory)) {
        allCategories[cat] = (allCategories[cat] || 0) + count;
      }
    }

    if (Object.keys(allCategories).length > 0) {
      for (const [cat, count] of Object.entries(allCategories)) {
        msg += `  ${cat}: ${count}\n`;
      }
    } else {
      msg += '  _пока нет данных_\n';
    }

    msg += '\n━━━━━━━━━━━━━━━━━━━━━\n';

    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getMainMenu() });
    return;
  }

  // === ДОСТИЖЕНИЯ ===
  if (text === '🏅 Достижения') {
    setUserState(chatId, { menu: 'achievements' });

    let msg = '🏅 *Достижения*\n\n';
    msg += '━━━━━━━━━━━━━━━━━━━━━\n\n';

    for (const user of Object.values(USERS)) {
      const stats = getPlayerStats(user.id);
      const unlocked = getUnlockedAchievements(stats);
      const locked = getLockedAchievements(stats);
      const totalAchievements = Object.keys(ACHIEVEMENTS).length;

      msg += `👤 *${user.name}*\n`;
      msg += `${unlocked.length}/${totalAchievements} открыто\n\n`;

      if (unlocked.length > 0) {
        msg += '✅ *Получены:*\n';
        unlocked.forEach(a => {
          msg += `  ${a.name}\n    _${a.desc}_\n`;
        });
        msg += '\n';
      }

      if (locked.length > 0) {
        msg += '🔒 *Следующие:*\n';
        const nextFew = locked.slice(0, 4);
        nextFew.forEach(a => {
          msg += `  ${a.name} — ${a.desc}\n`;
        });
        if (locked.length > 4) {
          msg += `  _...и ещё ${locked.length - 4}_\n`;
        }
      }

      msg += '\n━━━━━━━━━━━━━━━━━━━━━\n\n';
    }

    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getMainMenu() });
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

      // Генерируем идею блюда
      bot.sendMessage(chatId, '🤖 Генерирую идею блюда...');

      const idea = await generateMealIdea(state.mealType, selected);
      setUserState(chatId, { menu: 'main' });

      bot.sendMessage(chatId,
        `🍳 *Идея блюда для ${state.mealType}:*\n\n${idea}\n\n_Ингредиенты: ${selected.join(', ')}_`,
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

    bot.sendMessage(chatId, '🤖 Генерирую идею блюда...');
    const idea = await generateMealIdea(state.mealType, selected);
    setUserState(chatId, { menu: 'main' });

    bot.sendMessage(chatId,
      `🍳 *Идея блюда для ${state.mealType}:*\n\n${idea}\n\n_Ингредиенты: ${selected.join(', ')}_`,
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
