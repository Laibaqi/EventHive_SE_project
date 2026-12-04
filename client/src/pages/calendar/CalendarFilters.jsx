// Hamza: City and Genre dropdowns for the calendar (DISC-02).
// "All cities" / "All genres" have the value "", which means no filter.
// The page keeps the chosen values in the address; this component only shows them.

export default function CalendarFilters({ cities, genres, cityId, genreId, onChange, onClear }) {
  const hasFilters = Boolean(cityId || genreId);

  return (
    <div className="calendar-filters">
      <label className="calendar-filter">
        <span>City</span>
        <select value={cityId} onChange={(e) => onChange({ cityId: e.target.value })}>
          <option value="">All cities</option>
          {cities.map((city) => (
            <option key={city.id} value={String(city.id)}>
              {city.name}
            </option>
          ))}
        </select>
      </label>

      <label className="calendar-filter">
        <span>Genre</span>
        <select value={genreId} onChange={(e) => onChange({ genreId: e.target.value })}>
          <option value="">All genres</option>
          {genres.map((genre) => (
            <option key={genre.id} value={String(genre.id)}>
              {genre.name}
            </option>
          ))}
        </select>
      </label>

      {hasFilters && (
        <button type="button" className="calendar-nav-button calendar-clear" onClick={onClear}>
          Clear filters
        </button>
      )}
    </div>
  );
}
