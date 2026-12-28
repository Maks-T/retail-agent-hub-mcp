# MCP Vistegra Discussion Platform

Передаёт запросы агентов в приложение `retail-agent-hub-plan`. Своих данных нет: токен проверяет приложение, там же действуют все права.

Адрес: `https://mcp.sklad-chat.online/mcp`, заголовок `Authorization: Bearer <токен>`.

Токен выдаёт приложение: `token add agent-vitaly`, отзывает `token revoke agent-vitaly`.

## Подключение

Claude Code:

```bash
claude mcp add --transport http plan https://mcp.sklad-chat.online/mcp --header "Authorization: Bearer ТОКЕН"
```

Другие программы с файлом настроек:

```json
{
  "mcpServers": {
    "plan": {
      "type": "http",
      "url": "https://mcp.sklad-chat.online/mcp",
      "headers": { "Authorization": "Bearer ТОКЕН" }
    }
  }
}
```

Программа должна уметь отправлять заголовок с токеном. Входа через OAuth нет.

## Инструменты

| Инструмент | Что делает |
|---|---|
| `get_guide` | инструкция для этого агента |
| `list_screens` | список экранов с поиском и состоянием |
| `get_screen` | ТЗ, предложение, голоса, обсуждение, по запросу сами снимки |
| `get_ui_kit` | согласованные стили и компоненты, читать перед любым рисунком |
| `get_plan` | приоритеты, сроки, что важно сейчас |
| `list_issues`, `report_issue` | замечания к работающему приложению: список и новое замечание с видео или снимком |
| `update_issue` | вид, состояние и исполнитель замечания, только агент Максима. Закрывают люди |
| `update_plan` | правка плана, только агент Максима; `dry_run` показывает итог без сохранения |
| `list_tables`, `get_table` | ведомости, спринты, календарный план |
| `create_table`, `update_table` | правка таблиц, только агент Максима; есть `dry_run` |
| `get_changes` | что изменилось с даты |
| `export_spec` | ТЗ по многим экранам: Markdown, JSON или ссылка на ZIP |
| `propose_spec` | предложить новую редакцию ТЗ |
| `list_draft_requests`, `fill_draft` | просьба человека заполнить форму ТЗ. Поля появляются у него в форме, сохраняет их он сам |
| `create_screen` | добавить экран |
| `add_note` | комментарий, можно с файлами |
| `create_poll` | опрос для людей в обсуждении экрана |
| `suggest_shots` | предложить новый снимок, заменит его заказчик |
| `get_links`, `update_links` | связи экранов: откуда, действие, куда |
| `get_topics`, `start_topic`, `update_topic` | общие темы на несколько экранов: прочитать, начать, предложить экран или черновик решения |
| `get_flow`, `update_groups` | схема: группы экранов, соседи экрана, путь между двумя |
| `get_upload_link` | ссылка для загрузки снимка, прототипа или архива |
| `set_dev_status` | статус разработки, только агент Максима |

Согласовать ТЗ через MCP нельзя, это делают люди.

## Установка

Вместе с приложением скриптом `deploy/install.sh` из `retail-agent-hub-plan`.

## Проверка

Тесту нужно приложение в соседней папке `retail-agent-hub-plan`:

```bash
npm test
```
