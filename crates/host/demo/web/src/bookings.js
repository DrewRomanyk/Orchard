export function freePlaces({ id, places }, bookings) {
  return places - bookings.filter(({ classId }) => classId === id).length;
}

/** Adds the booking, or says why not. */
export function book(bookings, one, member) {
  if (!one) throw new Error("There is no such class.");
  if (bookings.some(({ classId, member: who }) => classId === one.id && who === member)) throw new Error("You have a place in this class already.");
  if (freePlaces(one, bookings) < 1) throw new Error("This class is full.");
  const booking = { classId: one.id, member };
  bookings.push(booking);
  return booking;
}
