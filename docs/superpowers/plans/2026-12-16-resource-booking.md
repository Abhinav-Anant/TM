# Resource Booking Implementation Plan

**Spec:** docs/superpowers/specs/2026-12-16-resource-booking-design.md

### Task 1: Server
Create `server/model/resource.model.js`, `server/model/booking.model.js`, `server/utils/booking.js` (pure: overlap, clip, office hours), `server/controller/resource.controller.js`, `server/controller/booking.controller.js`, `server/routes/resource.route.js`, `server/routes/booking.route.js`. Modify `server/index.js` (routes, seed), `notification.model.js` (types + `booking` ref), `notificationPrefs.js` (5 events), `notify.js` (`booking` link to /bookings), `reminders.js` (`scanBookings`), `calendar.controller.js` (bookings), `reports.controller.js` (resources kind).
- Smoke tests for the pure helpers; e2e block "Resource booking": seed room, admin CRUD + approver, member books, clash 409 (incl. concurrent pair), approval flow + notifications, auto-reject, reminder, cancel, calendar, utilisation report.

### Task 2: Web
`pages/Admin/ManageResources.jsx`, `pages/Bookings.jsx`, `components/BookingForm.jsx`; modify App.jsx routes, data.js menus, apiPaths.js, CalendarView.jsx, Reports.jsx, NotificationBell.jsx. Build, lint, browser check with screenshots.
