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
    cookingIdeas: [],
    stats: {
      totalAssigned: 0,
      totalCancelled: 0,
      totalCooking: 0,
      userStats: {},
    },
  };
}

let appData = loadData();
// Миграция: если stats нет в данных — добавляем
if (!appData.stats) {
  appData.stats = {
    totalAssigned: 0,
    totalCancelled: 0,
    totalCooking: 0,
    userStats: {},
  };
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
      ['❌ Отменить задание'],
      ['📊 Статистика'],
    ],
    resize_keyboard: true,
  };
}

function getNavigationButtons() {
  return ['◀️ Назад', '🏠 Главное меню'];
}

function getCategoryKeyboard() {
  const buttons = Object.keys(TASK_CATEGORIES).map(cat => [cat]);
  buttons.push(getNavigationButtons());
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
  buttons.push(getNavigationButtons());
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

function getMealTypeKeyboard() {
  return {
    keyboard: [
      ['🌅 Завтрак', '☀️ Обед', '🌙 Ужин'],
      getNavigationButtons(),
    ],
    resize_keyboard: true,
  };
}

function getIngredientGroupKeyboard() {
  const buttons = Object.keys(INGREDIENTS).map(g => [g]);
  buttons.push(['✅ Сгенерировать идеи']);
  buttons.push(getNavigationButtons());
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
  buttons.push(['✅ Готово — сгенерировать']);
  buttons.push(getNavigationButtons());
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

function getCancelKeyboard() {
  return {
    keyboard: [getNavigationButtons()],
    resize_keyboard: true,
  };
}

// ============ ЛОГИКА ЗАДАНИЙ ============

function assignTask(taskName, category, userId) {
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

  // Обновляем статистику
  appData.stats.totalAssigned++;
  const uid = String(assignedTo.id);
  if (!appData.stats.userStats[uid]) {
    appData.stats.userStats[uid] = { name: assignedTo.name, assigned: 0, cancelled: 0 };
  }
  appData.stats.userStats[uid].assigned++;

  saveData(appData);
  return task;
}

function cancelTask(taskIndex) {
  const today = new Date().toISOString().split('T')[0];
  if (appData.tasks[today] && appData.tasks[today][taskIndex]) {
    appData.tasks[today][taskIndex].status = 'cancelled';
    const cancelledTask = {
      ...appData.tasks[today][taskIndex],
      cancelledAt: new Date().toISOString(),
    };
    appData.history.push(cancelledTask);

    // Обновляем статистику
    appData.stats.totalCancelled++;
    const uid = String(cancelledTask.assignedTo);
    if (!appData.stats.userStats[uid]) {
      appData.stats.userStats[uid] = { name: cancelledTask.assignedToName, assigned: 0, cancelled: 0 };
    }
    appData.stats.userStats[uid].cancelled++;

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

// ============ СТАТИСТИКА ============

function getStatsMessage() {
  const stats = appData.stats;
  const users = Object.values(USERS);

  let msg = '📊 *Статистика*\n\n';
  msg += `🎲 Всего заданий распределено: *${stats.totalAssigned}*\n`;
  msg += `❌ Всего отменено: *${stats.totalCancelled}*\n`;
  msg += `🍳 Всего идей блюд: *${stats.totalCooking}*\n\n`;

  msg += '👤 *По пользователям:*\n\n';
  users.forEach(user => {
    const uid = String(user.id);
    const uStat = stats.userStats[uid] || { assigned: 0, cancelled: 0 };
    msg += `*${user.name}*\n`;
    msg += `  📋 Назначено: ${uStat.assigned}\n`;
    msg += `  ❌ Отменено: ${uStat.cancelled}\n`;
    msg += `  ✅ Выполнено (расчётное): ${uStat.assigned - uStat.cancelled}\n\n`;
  });

  return msg;
}

// ============ AI ГЕНЕРАЦИЯ БЛЮД ============

async function generateMealIdeas(mealType, ingredients) {
  if (!openai) {
    return '⚠️ AI не подключён. Добавьте OPENAI_API_KEY в .env файл для генерации идей блюд.';
  }

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

  const prompt = `Ты — креативный кулинарный помощник. На основе выбранных пользователем ингредиентов предложи 3-5 РАЗНЫХ идей блюд.

ВАЖНЫЕ ПРАВИЛА:
- НЕ нужно использовать ВСЕ выбранные ингредиенты в одном блюде
- Каждое блюдо должно быть вкусным и сбалансированным
- Можно добавлять базовые продукты сверх выбранного (масло, соль, специи, зелень и т.д.) для целостности блюда
- Блюда должны подходить для типа приёма пищи: ${mealType}
- Не повторяйся — каждое блюдо должно быть уникальным

Выбранные ингредиенты: ${ingredients.join(', ')}

Ответь СТРОГО в формате для каждого блюда:

🍽️ *Название блюда*
Краткое описание (1-2 предложения)
🛒 Нужно: список основных продуктов
💡 Совет: один короткий совет

Отвечай на русском языке. Будь креативным!`;

  try {
    const completion = await openai.chat.completions.create({
      model: model,
      messages: [
        { role: 'system', content: 'Ты — креативный кулинарный помощник. Предлагаешь несколько идей блюд без подробных рецептов. Отвечаешь на русском языке. Каждое блюдо должно быть сбалансированным и не обязательно использовать все ингредиенты.' },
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
      return '⚠️ Неверный API ключ. Проверь OPENAI_API_KEY.';
    } else if (error.status === 404) {
      return '⚠️ Модель не найдена. Проверь OPENAI_MODEL и CLOUDFLARE_ACCOUNT_ID.';
    } else if (error.status === 403) {
      return '⚠️ Нет доступа. Проверь что Account ID правильный и у токена есть права на AI.';
    }
    return `⚠️ Ошибка AI: ${error.message || 'неизвестная ошибка'}. Попробуй позже.`;
  }
}

// ============ ФУНКЦИИ НАВИГАЦИИ ============

function showMainMenu(chatId, userName) {
  setUserState(chatId, { menu: 'main' });
  bot.sendMessage(chatId,
    `🏠 *Главное меню*\n\nПривет, ${userName}! 👋\n\nВыбери действие:`,
    { parse_mode: 'Markdown', reply_markup: getMainMenu() }
  );
}

function handleBackButton(chatId, state, userName) {
  switch (state.menu) {
    case 'categories':
      showMainMenu(chatId, userName);
      break;

    case 'tasks':
      setUserState(chatId, { menu: 'categories' });
      bot.sendMessage(chatId,
        '📂 *Выбери категорию задания:*\n\nНажми на нужную категорию:',
        { parse_mode: 'Markdown', reply_markup: getCategoryKeyboard() }
      );
      break;

    case 'meal_type':
      showMainMenu(chatId, userName);
      break;

    case 'ingredient_groups':
      setUserState(chatId, { menu: 'meal_type', selectedIngredients: state.selectedIngredients || [] });
      bot.sendMessage(chatId,
        '🍳 *Что приготовить?*\n\nВыбери тип приёма пищи:',
        { parse_mode: 'Markdown', reply_markup: getMealTypeKeyboard() }
      );
      break;

    case 'ingredients':
      setUserState(chatId, { ...state, menu: 'ingredient_groups', currentGroup: null });
      const selected = state.selectedIngredients || [];
      let msg = '🧺 *Выбранные ингредиенты:*\n';
      if (selected.length > 0) {
        msg += selected.join(', ') + '\n\n';
      } else {
        msg += '_пока ничего не выбрано_\n\n';
      }
      msg += 'Выбери ещё группу или сгенерируй идеи:';
      bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getIngredientGroupKeyboard() });
      break;

    case 'cancel':
      showMainMenu(chatId, userName);
      break;

    case 'stats':
      showMainMenu(chatId, userName);
      break;

    default:
      showMainMenu(chatId, userName);
      break;
  }
}

// ============ ОБРАБОТКА СООБЩЕНИЙ ============

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text;

  if (!ALLOWED_IDS.includes(userId)) {
    bot.sendMessage(chatId, '⛔ У вас нет доступа к этому боту.');
    return;
  }

  const userName = USERS[userId]?.name || msg.from.first_name;
  const state = getUserState(chatId);

  // === ГЛАВНОЕ МЕНЮ (кнопка) ===
  if (text === '🏠 Главное меню') {
    showMainMenu(chatId, userName);
    return;
  }

  // === /start ===
  if (text === '/start') {
    showMainMenu(chatId, userName);
    return;
  }

  // === КНОПКА "НАЗАД" ===
  if (text === '◀️ Назад') {
    handleBackButton(chatId, state, userName);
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
      const task = assignTask(text, state.category, userId);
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
    const statsMsg = getStatsMessage();
    bot.sendMessage(chatId, statsMsg, {
      parse_mode: 'Markdown',
      reply_markup: {
        keyboard: [getNavigationButtons()],
        resize_keyboard: true,
      },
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
    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getCancelKeyboard() });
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

  // === ЧТО ПРИГОТОВИТЬ? ===
  if (text === '🍳 Что приготовить?') {
    setUserState(chatId, { menu: 'meal_type' });
    bot.sendMessage(chatId,
      '🍳 *Что приготовить?*\n\nВыбери тип приёма пищи:',
      { parse_mode: 'Markdown', reply_markup: getMealTypeKeyboard() }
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

      const ideas = await generateMealIdeas(state.mealType, selected);

      // Обновляем статистику
      appData.stats.totalCooking++;
      saveData(appData);

      setUserState(chatId, { menu: 'main' });

      bot.sendMessage(chatId,
        `🍳 *Идеи блюд для ${state.mealType}:*\n\n${ideas}\n\n_Выбранные ингредиенты: ${selected.join(', ')}_`,
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
      return;
    }
  }

  // === ГЕНЕРАЦИЯ из групп ингредиентов ===
  if (state.menu === 'ingredient_groups' && text === '✅ Сгенерировать идеи') {
    const selected = state.selectedIngredients || [];
    if (selected.length === 0) {
      bot.sendMessage(chatId, '⚠️ Выбери хотя бы один ингредиент! Нажми на группу и выбери продукты.');
      return;
    }

    bot.sendMessage(chatId, '🤖 Генерирую идеи блюд...');
    const ideas = await generateMealIdeas(state.mealType, selected);

    // Обновляем статистику
    appData.stats.totalCooking++;
    saveData(appData);

    setUserState(chatId, { menu: 'main' });

    bot.sendMessage(chatId,
      `🍳 *Идеи блюд для ${state.mealType}:*\n\n${ideas}\n\n_Выбранные ингредиенты: ${selected.join(', ')}_`,
      { parse_mode: 'Markdown', reply_markup: getMainMenu() }
    );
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
