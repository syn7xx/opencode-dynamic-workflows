/**
 * The Workflows GUI plugin's Russian copy. English (`./en.ts`) is the source and the fallback: a key this file
 * lacks is read from English. Pick the plural category with CLDR's rules for `ru` (`one`/`few`/`many`), which
 * `ctx.plural` selects by `count`; `other` is the safety net the SDK falls back to.
 */
export default {
  "panel.title": "Воркфлоу",
  "panel.titleSession": "Воркфлоу (эта сессия)",
  "panel.empty": "Запусков пока нет. Попросите агента написать воркфлоу или сохраните его в .opencode/workflows/.",
  "panel.emptyFilter": "Ничего не подходит под этот фильтр.",
  "panel.loading": "Загрузка…",

  "group.live": "Активные",
  "group.recent": "Недавние",
  "group.saved": "Сохранённые",

  "command.open": "Воркфлоу: открыть список запусков",
  "command.openPanel": "Воркфлоу: открыть панель запусков",
  "command.answer": "Воркфлоу: ответить на ожидающий вопрос",
  "command.cleanup": "Воркфлоу: удалить сессии юнитов завершённых запусков",
  "command.pair": "Воркфлоу: подключить браузер (веб-приложение)",
  "command.openSettings": "Воркфлоу: открыть настройки",

  "action.refresh": "Обновить",
  "action.openBrowser": "Открыть в браузере",
  "action.filter": "Фильтр",
  "action.answer": "Ответить",
  "action.stop": "Остановить",
  "action.resume": "Возобновить",
  "action.save": "Сохранить",
  "action.discard": "Отменить правки",
  "action.deleteUnits": "Удалить сессии юнитов",
  "action.stopUnit": "Остановить юнит",
  "action.restartUnit": "Перезапустить юнит",
  "action.transcript": "Транскрипт",
  "action.parentSession": "Сессия запуска",
  "action.parentSessionHelp": "Сессия, из которой запущен этот воркфлоу",
  "action.back": "Назад",
  "action.runInSession": "Запустить в сессии",
  "action.startNow": "Запустить сейчас",
  "action.dismiss": "Отклонить",
  "action.choose": "Выбрать",
  "action.showAllUnits": "Показать все юниты",

  "section.units": "Юниты",
  "section.result": "Результат",
  "section.activity": "Активность",
  "section.prompt": "Промпт",
  "section.output": "Вывод",

  "label.saved": "сохранён",
  "label.inline": "встроенный",
  "label.needsArgs": "нужны аргументы",
  "label.unit": "юнит",
  "label.units": "юнитов",
  "label.tokens": "ток",
  "label.unitsProgress": "{{settled}} из {{total}}",
  "label.errors": "ошибок: {{count}}",
  "label.budget": "бюджет {{meter}} {{spent}} из {{total}}",

  "units.none": "Юнитов пока нет.",
  "unit.notStarted": "не начат",
  "unit.typed": "типизирован",
  "unit.noOutput": "Нет вывода.",

  "ask.typeOwn": "Введите свой ответ",
  "ask.placeholder": "Введите ответ",
  "ask.sending": "Отправка…",
  "ask.settledElsewhere": "На этот вопрос уже ответили в другом месте.",
  "ask.answerSent": "Ответ отправлен.",
  "ask.dismissed": "Отклонено; запуск продолжится без ответа.",
  "ask.kindPermission": "Разрешение",
  "ask.kindForm": "Вопрос (форма OpenCode)",
  "ask.kindScript": "Вопрос от воркфлоу",
  "ask.kindUnit": "Вопрос от юнита",
  "ask.kindApprovalRun": "Запустить этот встроенный воркфлоу?",
  "ask.kindApprovalSave": "Сохранить этот встроенный воркфлоу?",
  "ask.approvalMeta": "{{size}} · sha256 {{sha}}…",
  "ask.notSent": "Не отправлено: {{error}}",
  "ask.notDismissed": "Не отклонено: {{error}}",
  "ask.noResource": "(нет ресурса)",
  "ask.progress": "({{current}} из {{total}})",

  "confirm.deleteTitle": "Удалить сессии юнитов и помощников?",
  "confirm.deleteBody":
    "Удалить {{count}} сессий юнитов и {{helpers}} сессий помощников для {{name}}? Помощники: {{marked}} с маркером запуска + {{cascade}} детей юнитов, удаляются каскадом. Их транскрипты исчезнут из OpenCode; запись запуска останется.",
  "confirm.delete": "Удалить",

  "toast.started": "Запущен {{name}}.",
  "toast.resumed": "{{name}} возобновлён: завершённые юниты воспроизводятся, остальные выполняются заново.",
  "toast.saved": "Сохранён как «{{key}}».",
  "toast.sent": "Команда /{{command}} отправлена в сессию.",
  "toast.cleaned": "Очищено запусков: {{runs}}; удалено сессий: {{deleted}}.",
  "toast.cleanupFailed": "Удалено сессий: {{deleted}}; не удалено: {{failed}} — {{error}}.",
  "toast.waiting": "{{name}} ждёт вас — откройте панель «Воркфлоу».",
  "toast.finished": "{{name}}: {{status}}.",
  "toast.noSaved": "Нет завершённых запусков, отмеченных для очистки.",
  "toast.nothingWaiting": "Ни один воркфлоу не ждёт ответа.",
  "toast.noSessions": "У этого запуска нет сессий юнитов для удаления.",
  "toast.notification": "Воркфлоу {{name}}",
  "toast.needsYou": "ждёт вас",

  "pill.title": "Воркфлоу ждут вас",
  "pill.waiting.one": "{{count}} ждёт",
  "pill.waiting.few": "{{count}} ждут",
  "pill.waiting.many": "{{count}} ждут",
  "pill.waiting.other": "{{count}} ждут",

  "saved.runTitle": "Запуск {{key}}",
  "saved.runDescription": "{{description}}\nОпишите, что нужно: агент соберёт аргументы и запустит.",
  "saved.runPlaceholder": "Что нужно сделать?",
  "saved.saveDescription": "Запишет скрипт запуска в .opencode/workflows/<name>.ts",
  "saved.failed": "{{action}}: {{error}}",

  "pair.title": "Подключение браузера",
  "pair.body":
    "Откройте {{url}} на другом устройстве и введите код:\n\n    {{code}}\n\nОдноразовый; истекает в {{time}}.",

  // Настройки › Воркфлоу (страница настроек в desktop)
  "settings.description": "Статус и опции плагина Воркфлоу.",
  "settings.scope.global": "Глобально",
  "settings.scope.project": "Этот проект",
  "settings.scope.projectDisabled":
    "Настройки проекта недоступны: проектные конфиги отключены (OPENCODE_DISABLE_PROJECT_CONFIG).",
  "settings.scope.noDirectory": "Настройки «Этот проект» появятся, когда откроется сессия в каком-нибудь проекте.",
  "settings.savedIn": "Сохранено в {{file}}",
  "settings.willCreate": "Будет создан: {{file}}",
  "settings.outsideEditable": "Опции заданы в {{file}}, который здесь не редактируется — поправьте файл вручную.",
  "settings.envContent": "Опции заданы через OPENCODE_CONFIG_CONTENT и здесь не редактируются.",
  "settings.globalOverridden":
    "В этом проекте действуют настройки проекта ({{file}}); глобальные здесь к нему не применяются.",
  "settings.projectShared": "Файл проекта общий: если он попадёт в git, настройки получит вся команда.",
  "settings.saved": "Опции сохранены.",
  "settings.saveFailed": "Не сохранено: {{error}}",
  "settings.saveBlocked": "Сохранение заблокировано: {{keys}}.",
  "settings.savedCancelled": "Ожидающие подтверждения и вопросы отменены перезагрузкой.",
  "settings.restartToast": "Опции Gateway применятся после перезапуска OpenCode.",
  "settings.approvalReset": "Следующий встроенный воркфлоу снова спросит.",
  "settings.returned": "Возвращены глобальные опции.",
  "settings.removeFailed": "Не удалено: {{error}}",
  "settings.confirmReturnTitle": "Вернуться к глобальным опциям?",
  "settings.confirmReturnBody":
    "Запись плагина будет удалена из {{file}}. Без глобальной записи плагин в этом проекте выключен.",
  "settings.confirmReturn": "Удалить",

  "settings.runs": "Запуски",
  "settings.inline.title": "Встроенные воркфлоу",
  "settings.inline.help": "Воркфлоу, написанные моделью: каждый раз спрашивать, разрешать или запрещать.",
  "settings.inline.ask": "Спрашивать",
  "settings.inline.allow": "Разрешать",
  "settings.inline.deny": "Запрещать",
  "settings.inlineCapabilities.title": "Возможности встроенных запусков",
  "settings.inlineCapabilities.help":
    "Дать встроенным запускам ctx.$, ctx.file и ctx.fetch. Долговечные запуски имеют их всегда.",
  "settings.startMode.title": "Способ запуска воркфлоу",
  "settings.startMode.help":
    "В фоне — вызов сразу вернёт runId, а по завершении запуска придёт уведомление. Дождаться завершения — вызов ждёт конца воркфлоу.",
  "settings.startMode.background": "В фоне",
  "settings.startMode.sync": "Дождаться завершения",
  "settings.notify.title": "Уведомления",
  "settings.notify.help": "Когда фоновый запуск завершится, отправить уведомление в его сессию.",
  "settings.retention.title": "После успеха",
  "settings.retention.help":
    "delete-on-success отмечает успешные запуски для очистки; /workflows cleanup затем удаляет их сессии юнитов.",
  "settings.retention.keep": "Оставлять сессии юнитов",
  "settings.retention.delete": "Отмечать для очистки",
  "settings.inlineApproval.title": "Встроенные: всегда для этого проекта",
  "settings.inlineApproval.help": "Встроенные воркфлоу были разрешены этому проекту без вопроса.",
  "settings.inlineApproval.reset": "Сбросить",

  "settings.limits": "Лимиты",
  "settings.maxConcurrentUnits.title": "Юнитов одновременно",
  "settings.maxConcurrentUnits.help":
    "Юнитов в полёте на запуск. meta.concurrency воркфлоу может уменьшить, но не увеличить. Пусто — действует значение по умолчанию. По умолчанию: {{count}}.",
  "settings.maxConcurrentRuns.title": "Запусков параллельно",
  "settings.maxConcurrentRuns.help":
    "Запусков выполняется одновременно в процессе OpenCode; остальные ждут в очереди. Пусто — действует значение по умолчанию. По умолчанию: {{count}}.",
  "settings.limits.maxUnits.title": "Юнитов на запуск",
  "settings.limits.maxUnits.help":
    "Жёсткий лимит юнитов на запуск. Пусто — действует значение по умолчанию. По умолчанию: {{count}}.",
  "settings.limits.maxItemsPerCall.title": "Элементов на вызов",
  "settings.limits.maxItemsPerCall.help":
    "Жёсткий лимит элементов на вызов parallel/pipeline. Пусто — действует значение по умолчанию. По умолчанию: {{count}}.",
  "settings.limits.maxUnitSteps.title": "Шагов на юнит",
  "settings.limits.maxUnitSteps.help":
    "Жёсткий лимит запросов к модели на юнит. Пусто — действует значение по умолчанию. По умолчанию: {{count}}.",

  "settings.providers": "Лимиты для провайдеров",
  "settings.providers.none": "Лимиты провайдеров не заданы.",
  "settings.providers.pick": "Выбрать провайдера",
  "settings.providers.limitHelp": "Для подписки с лимитом запросов; применяется без перезапуска.",
  "settings.providers.add": "Добавить",
  "settings.providers.remove": "Убрать лимит",

  "settings.gateway": "Gateway (эти настройки применяются после перезапуска OpenCode)",
  "settings.gateway.status.title": "Статус Gateway",
  "settings.gateway.status.help": "Адрес, по которому Gateway работает сейчас.",
  "settings.gateway.status.off": "Выключен — TUI и это приложение используют RPC плагина.",
  "settings.gateway.status.on": "Включён — веб-панель на {{url}}.",
  "settings.gateway.enabled.title": "Запуск Gateway",
  "settings.gateway.enabled.help":
    "Встроенный HTTP- и SSE-сервер плагина (веб-панель Workflows и внешние клиенты). TUI и это приложение работают без него.",
  "settings.gateway.bind.title": "Адрес привязки",
  "settings.gateway.bind.help": "Только этот компьютер (127.0.0.1), локальная сеть (0.0.0.0), Tailscale или IP-адрес.",
  "settings.gateway.bind.loopback": "Этот компьютер",
  "settings.gateway.bind.lan": "Локальная сеть",
  "settings.gateway.bind.tailscale": "Tailscale",
  "settings.gateway.bind.ip": "IP-адрес",
  "settings.gateway.bind.netWarning":
    "Сервер доступен из сети: устройства с токеном и перечисленные источники могут читать запуски.",
  "settings.gateway.port.title": "Порт",
  "settings.gateway.port.help":
    "Если порт занят, берётся следующий свободный. Пусто — действует значение по умолчанию. По умолчанию: {{count}}.",
  "settings.gateway.auth.title": "Аутентификация",
  "settings.gateway.auth.help":
    "Управляющие действия требуют токен; вариант none убирает аутентификацию для loopback-клиентов только при loopback-привязке.",
  "settings.gateway.auth.token": "Токен",
  "settings.gateway.auth.none": "Без аутентификации",
  "settings.gateway.auth.noneNote":
    "«Без аутентификации» действует только на привязке к этому компьютеру — здесь она не применяется.",
  "settings.gateway.allowedOrigins.title": "Разрешённые источники",
  "settings.gateway.allowedOrigins.help":
    "Источники браузера, кроме этого, которым можно обращаться к API Gateway: для них включается CORS и разрешаются запросы на изменение. Пусто — только собственная страница Gateway (например, http://127.0.0.1:4320). По одному в строке, например https://example.com.",
  "settings.gateway.allowedOrigins.placeholder": "https://example.com",
  "settings.gateway.web.title": "Веб-приложение",
  "settings.gateway.web.help":
    "Включено — веб-панель отдаётся браузерам и есть кнопка её открытия. Выключено — панель недоступна, но API и SSE работают.",
  "settings.returnToGlobal": "Вернуться к глобальным",
} as const
