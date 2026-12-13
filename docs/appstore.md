# Публикация VentHub в App Store

Аккаунт разработчика — у знакомого («продавец» в App Store будет он: его имя увидят пользователи,
и юридически за приложение отвечает он — обсудите это заранее).

## 1. Что сделать владельцу аккаунта (один раз)

1. **App Store Connect → Users and Access → «+»**: пригласить ваш Apple ID с ролью **App Manager**
   и включить **Access to Certificates, Identifiers & Profiles** (или роль **Admin**).
   Тогда сборку можно подписывать и загружать с этого Mac без передачи паролей.
2. Сообщить **Team ID** (Membership → Team ID, 10 символов).
3. **Certificates, Identifiers & Profiles → Identifiers → «+» App ID**:
   Bundle ID `com.smartdeviceapp.home` (или свой, например `ru.<фамилия>.pritochka` — тогда поменяем в `mobile/app.json`).
   Дополнительные capabilities не нужны.
4. **App Store Connect → Apps → «+» New App**: платформа iOS, имя (см. ниже), основной язык — русский,
   Bundle ID из п.3, SKU — любой (например `venthub-ios`).

## 2. Карточка приложения (App Store Connect)

| Поле | Значение |
|---|---|
| Название (≤30) | **VentHub: приточная вентиляция** (на экране «Домой» — VentHub) |
| Категория | Утилиты (доп.: Образ жизни) |
| Возраст | 4+ |
| Цена | Бесплатно |
| Подзаголовок (≤30) | Управление приточкой по Wi‑Fi |
| Ключевые слова (≤100) | приточка,вентиляция,приточная установка,вентустановка,рекуператор,modbus,умный дом,климат,расписание |
| URL поддержки | нужна любая страница с контактом (например, страница с e‑mail) |
| URL политики конфиденциальности | **обязательно**, текст — `docs/privacy-policy.md` (разместить на любом публичном адресе) |

**Описание:**

> VentHub — удобное управление приточной вентиляционной установкой по Wi‑Fi в домашней сети.
>
> • Включение и выключение установки, отсчёт запуска и продувки нагревателя
> • Температура приточного воздуха и уставка, скорость вентилятора
> • Состояние вентилятора и нагревателя в реальном времени
> • Недельное расписание: до 6 событий в день (включение, выключение, температура, рециркуляция) и общий переключатель «Расписание вкл/выкл» одной кнопкой
> • Пошаговое подключение Wi‑Fi модуля к домашней сети и автоматический поиск модуля
> • Работает напрямую в локальной сети — без облака, регистрации и передачи данных
> • Светлая и тёмная тема, поддержка VoiceOver
>
> Совместимость: вентустановки с Wi‑Fi модулем VentControl (Modbus через Wi‑Fi). Нет установки под рукой — откройте демо‑режим на первом экране.

**Что нового (1.0.0):** Первая версия.

## 3. App Privacy (Конфиденциальность)
- **Data Not Collected / Сбор данных не ведётся.** Приложение ничего не отправляет в интернет:
  адрес модуля и сохранённое расписание лежат только на телефоне; пароль Wi‑Fi передаётся только модулю в локальной сети и не сохраняется.
- Шифрование: `ITSAppUsesNonExemptEncryption = false` уже в сборке — вопрос об экспортном контроле при загрузке не появится.

## 4. Заметки для проверяющего (App Review Information → Notes)

> The app controls a home supply‑ventilation unit through its Wi‑Fi module over the local network
> (no cloud, no account). Hardware is not required for review: on the first screen tap
> **«Посмотреть демо‑режим»** (View demo mode). A built‑in virtual unit then responds exactly like
> the real one: power on/off (15‑second start‑up countdown), temperature and fan speed, and the weekly
> schedule (tap the «Расписание» card; the switch turns the whole schedule on/off).
> Local Network permission is requested only to reach the unit's module on the user's Wi‑Fi.
> To leave the demo, tap «Выйти» in the yellow banner.

Логин не нужен — поле Sign‑in оставить пустым.

## 5. Скриншоты
Нужны для iPhone 6.9" (**1320 × 2868**) — это ровно размер экрана iPhone 17 Pro Max, так что можно снять прямо на телефоне
(в демо‑режиме или на своей приточке). 3–6 штук, например:
1. Главный экран в работе (температура, скорость, нагрев).
2. Запуск с обратным отсчётом.
3. Расписание недели.
4. Редактирование события расписания.
5. Мастер подключения модуля (шаг «Вернитесь в домашний Wi‑Fi»).
6. Тёмная тема.

## 6. Сборка и загрузка (с этого Mac, после п.1)
```bash
cd mobile
# 1) указать Team ID знакомого
#    app.json → expo.ios.appleTeamId = "XXXXXXXXXX"
npx expo prebuild --platform ios --clean
# 2) архив и загрузка
xcodebuild -workspace ios/VentHub.xcworkspace -scheme VentHub -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/VentHub.xcarchive -allowProvisioningUpdates archive
xcodebuild -exportArchive -archivePath build/VentHub.xcarchive -exportPath build/export \
  -exportOptionsPlist ExportOptions.plist -allowProvisioningUpdates   # method=app-store-connect, destination=upload
```
(или Xcode → Product → Archive → Distribute App → App Store Connect).
Каждая новая загрузка — увеличить `expo.ios.buildNumber`.

Дальше: **TestFlight** (вы и отец — сразу, без ревью для внутренних тестировщиков из команды, или внешние по ссылке
после короткой проверки) → **Отправить на ревью** в App Store.

## 7. Риски ревью, о которых стоит знать
- **2.1 Hardware**: закрыт демо‑режимом.
- **4.1 Подражание / 2.3.7 ключевые слова**: «VentControl» нельзя использовать в названии, подзаголовке и ключевых словах —
  только в описании как совместимость.
- **5.2 Интеллектуальная собственность**: «VentControl» и «Электротест» — чужие марки. В названии и иконке их нет;
  в описании — только как совместимость. Если ревью спросит — можно убрать упоминание из описания.
- **4.2 Минимальная функциональность**: приложение полноценное (управление, расписание, подключение).
- **Публичность**: если не хотите, чтобы приложение искали в App Store, после одобрения можно запросить
  **Unlisted distribution** (доступно только по прямой ссылке).
