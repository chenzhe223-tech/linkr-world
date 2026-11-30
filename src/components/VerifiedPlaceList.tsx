import { useState } from 'react';
import type { Trip } from '../lib/types';
import { placeView, tripPlacesOfCity } from '../data/tripData';
import { getCity } from '../data/cities';
import { dayCityId, dayItems, placesInTrip, tripCityIds } from '../lib/tripMath';

interface PlaceListProps {
  trip: Trip;
  selectedDay: number;
  selectedItemId: string | null;
  onSelectItem: (id: string) => void;
}

/** 可选推荐默认只露 8 个，其余折叠（信息少而精，数据不丢） */
const SPARE_DEFAULT = 8;

export function PlaceList({ trip, selectedDay, selectedItemId, onSelectItem }: PlaceListProps) {
  const [spareOpen, setSpareOpen] = useState(false);
  const dayList = dayItems(trip.items, selectedDay);
  const used = placesInTrip(trip);
  // 当天城市优先；转场日退到全程城市。匹配不到就空状态，绝不回退无关城市
  const dayCity = dayCityId(trip, selectedDay);
  const cityName = dayCity ? getCity(dayCity)?.name ?? '' : '';
  const spare = dayCity
    ? tripPlacesOfCity(dayCity).filter((p) => !trip.items.some((i) => i.placeId === p.id))
    : [];
  const spareShown = spareOpen ? spare : spare.slice(0, SPARE_DEFAULT);
  const cityCount = tripCityIds(trip).length;

  return (
    <div>
      <p className="block-title" style={{ marginBottom: 10 }}>
        当日地点 · {dayList.length} 处
      </p>

      <ul className="place-list">
        {dayList.length === 0 ? (
          <li>
            <p className="place-empty">
              {cityName
                ? `这一天还没有${cityName}的地点。`
                : '这一天还没有地点。'}
            </p>
          </li>
        ) : null}
        {dayList.map((item) => {
          const place = placeView(item.placeId);
          if (!place) return null;
          const isSel = item.id === selectedItemId;
          return (
            <li key={item.id} className={isSel ? 'is-selected' : ''}>
              <button
                type="button"
                className="place-row"
                onClick={() => onSelectItem(item.id)}
                aria-current={isSel ? 'true' : undefined}
              >
                <span className="pr-top">
                  <span className="pr-name">{place.name}</span>
                  <span className="pr-dist">
                    {place.district} · {item.time}
                  </span>
                </span>
                <span className="pr-facts">
                  <span className="pf">
                    门票 <b>{place.ticket === 0 ? '免费' : `¥${place.ticket}`}</b>
                  </span>
                  <span className="pf">开放 {place.hours}</span>
                </span>
                <span className="pr-tip">{place.tip}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mini-chips">
        <span className="mc">
          <b>{trip.days.length}</b>
          行程天数
        </span>
        <span className="mc">
          <b>{trip.items.length}</b>
          行程块数
        </span>
        <span className="mc">
          <b>{used.length}</b>
          涉及地点
        </span>
        {cityCount > 1 ? (
          <span className="mc">
            <b>{cityCount}</b>
            座城市
          </span>
        ) : null}
      </div>

      {spare.length > 0 ? (
        <>
          <p className="block-title" style={{ marginTop: 22, marginBottom: 10 }}>
            {cityName ? `「${cityName}」` : ''}还有 {spare.length} 处可选
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {spareShown.map((p) => (
              <span className="chip" key={p.id} title={`${p.nameEn} · ${p.district}`}>
                {p.name}
              </span>
            ))}
          </div>
          {spare.length > SPARE_DEFAULT ? (
            <button
              type="button"
              className="spare-toggle"
              onClick={() => setSpareOpen((v) => !v)}
              aria-expanded={spareOpen}
            >
              {spareOpen ? '收起' : `展开全部（${spare.length}）`}
            </button>
          ) : null}
          <p className="tiny-note">
            用日程下方的"加一个体验块"可以把其中任意一处排进某一天。
          </p>
        </>
      ) : dayCity ? (
        <p className="tiny-note" style={{ marginTop: 16 }}>
          {cityName}的可选地点都已排进行程。
        </p>
      ) : (
        <p className="tiny-note" style={{ marginTop: 16 }}>
          当前行程没有可匹配的城市，暂不提供额外推荐。
        </p>
      )}
    </div>
  );
}
