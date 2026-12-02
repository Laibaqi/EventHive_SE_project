// Hamza: month calendar of published events. Public, so guests can browse.
// The month and filters live in the address (/calendar?month=2026-12&cityId=1&genreId=3),
// so refresh and Back keep them.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import {
  buildMonthGrid,
  currentMonth,
  groupByDay,
  isValidMonth,
  monthLabel,
  shiftMonth,
  todayKey,
} from './dates';
import CalendarFilters from './CalendarFilters';
import MonthGrid from './MonthGrid';
import MonthList from './MonthList';
import './calendar.css';

// A city or genre id from the address counts only if it is a whole number above 0
// (the API answers 400 otherwise) and, once the dropdown lists have loaded, one of the options.
// Anything else is ignored, as if no filter was chosen.
function pickId(value, options) {
  if (!value || !/^[1-9]\d*$/.test(value)) return '';
  if (options && !options.some((option) => String(option.id) === value)) return '';
  return value;
}

export default function CalendarPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const monthParam = searchParams.get('month');
  const month = isValidMonth(monthParam) ? monthParam : currentMonth();

  // Cities and genres for the dropdowns: null = loading, 'failed', or { cities, genres }.
  const [lookups, setLookups] = useState(null);

  useEffect(() => {
    let ignore = false;
    api
      .get('/api/lookups')
      .then((data) => {
        if (!ignore) setLookups({ cities: data.cities || [], genres: data.genres || [] });
      })
      .catch(() => {
        // The calendar still works without filters, so this error is not shown.
        if (!ignore) setLookups('failed');
      });
    return () => {
      ignore = true;
    };
  }, []);

  const lists = lookups && lookups !== 'failed' ? lookups : null;
  // Without the lists there is no way to see or clear a filter, so none is applied.
  const cityId = lookups === 'failed' ? '' : pickId(searchParams.get('cityId'), lists?.cities);
  const genreId = lookups === 'failed' ? '' : pickId(searchParams.get('genreId'), lists?.genres);
  const hasFilters = Boolean(cityId || genreId);

  // Only the filters that are set are sent: /api/calendar?month=2026-12&cityId=1
  const query = new URLSearchParams({ month });
  if (cityId) query.set('cityId', cityId);
  if (genreId) query.set('genreId', genreId);
  const queryString = query.toString();

  const [retryCount, setRetryCount] = useState(0); // bumped by "Try again" to fetch again
  const requestKey = `${queryString}#${retryCount}`;

  // The last reply we got, tagged with the request it answers.
  const [result, setResult] = useState({ key: null, events: [], error: '' });

  useEffect(() => {
    // If the user changes month or filter before this reply arrives, ignore the old reply.
    let ignore = false;

    api
      .get(`/api/calendar?${queryString}`)
      .then((data) => {
        if (!ignore) setResult({ key: requestKey, events: data.events, error: '' });
      })
      .catch((err) => {
        if (!ignore) setResult({ key: requestKey, events: [], error: err.error });
      });

    return () => {
      ignore = true;
    };
  }, [queryString, requestKey]);

  // Still loading while the last reply is for a different month, filter or an older try.
  const loading = result.key !== requestKey;
  const events = loading ? [] : result.events;
  const error = loading ? '' : result.error;

  // Every change (month, city, genre) goes through here, so the others are kept in the address.
  // Filters that are empty or invalid are left out.
  function updateAddress(changes) {
    const next = { month, cityId, genreId, ...changes };
    const params = { month: next.month };
    if (next.cityId) params.cityId = next.cityId;
    if (next.genreId) params.genreId = next.genreId;
    setSearchParams(params);
  }

  function goToMonth(newMonth) {
    updateAddress({ month: newMonth });
  }

  function clearFilters() {
    updateAddress({ cityId: '', genreId: '' });
  }

  const label = monthLabel(month);
  const eventsByDay = groupByDay(events);
  const today = todayKey();

  return (
    <section className="calendar">
      <div className="calendar-header">
        <div>
          <h1>Calendar</h1>
          <p className="muted calendar-note">All times are Pakistan time (PKT).</p>
        </div>

        <div className="calendar-toolbar">
          <div className="calendar-nav">
            <button type="button" className="calendar-nav-button" onClick={() => goToMonth(shiftMonth(month, -1))}>
              <span aria-hidden="true">‹ </span>Previous
            </button>
            <button type="button" className="calendar-nav-button" onClick={() => goToMonth(currentMonth())}>
              Today
            </button>
            <button type="button" className="calendar-nav-button" onClick={() => goToMonth(shiftMonth(month, 1))}>
              Next<span aria-hidden="true"> ›</span>
            </button>
          </div>
          {/* aria-live so screen readers announce the new month after Previous / Next */}
          <h2 className="calendar-month" aria-live="polite">
            {label}
          </h2>
        </div>
      </div>

      {/* Shown once the lists have loaded; hidden if /api/lookups failed. */}
      {lists && (
        <CalendarFilters
          cities={lists.cities}
          genres={lists.genres}
          cityId={cityId}
          genreId={genreId}
          onChange={updateAddress}
          onClear={clearFilters}
        />
      )}

      {loading && (
        <p className="calendar-message muted" role="status">
          Loading events…
        </p>
      )}

      {error && (
        <div className="calendar-message calendar-error" role="alert">
          <p className="error">{error}</p>
          <button type="button" className="button" onClick={() => setRetryCount((count) => count + 1)}>
            Try again
          </button>
        </div>
      )}

      {!loading && !error && events.length === 0 && (
        <p className="calendar-message calendar-empty">
          {hasFilters
            ? `No events match these filters in ${label}. Try another month or clear the filters.`
            : `No events in ${label} yet. Try another month.`}
        </p>
      )}

      {/* Both views are rendered; calendar.css shows the list below 640px and the grid above it.
          key={month} resets the grid's "+N more" state when the month changes. */}
      <MonthGrid key={month} weeks={buildMonthGrid(month)} eventsByDay={eventsByDay} today={today} />
      <MonthList eventsByDay={eventsByDay} today={today} />
    </section>
  );
}
