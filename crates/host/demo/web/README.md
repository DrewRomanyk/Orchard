# ridgeline-web

Where members of the Ridgeline climbing gyms book their classes. `PORT=8000 node server.js` shows it.

- `src/timetable.js` knows the classes of each gym and when they are next.
- `src/bookings.js` has the rules: who has a place, and when a class is full.
- `src/passes.js` says what a day pass costs.
- `src/page.js` draws the page in the browser. It decides nothing.

Bookings live in memory here. In the gyms the same rules run on the booking service.

`node --test` runs the tests, and `node scripts/accessibility.js` looks for fields and buttons without a name.
