# 2-комнатные новостройки Кракова до 650 000 PLN — интерактивная карта

Статическая страница (один файл `index.html`, Leaflet вшит, без сборки и зависимостей).

- 55 ЖК, 176 квартир (otodom.pl, rynek pierwotny, выгрузка 14.12.2026)
- фильтры: цена, площадь, дзельница, застройщик, harmonogram 20/80
- подложка: OpenStreetMap.de / Esri с автопереключением при недоступности тайлов

## Деплой на Render

Вариант 1 (Blueprint): Dashboard → New → Blueprint → выбрать этот репозиторий. Render прочитает `render.yaml`.

Вариант 2 (Static Site вручную): New → Static Site → подключить репозиторий →
Build Command: пусто, Publish Directory: `.`.
