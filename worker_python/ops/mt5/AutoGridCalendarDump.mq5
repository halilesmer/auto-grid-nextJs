//+------------------------------------------------------------------+
//| AutoGridCalendarDump.mq5  (NWS-02, Messung der Gold-Pfeile)      |
//| Einmaliger Dienst: schreibt den MT5-Wirtschaftskalender der      |
//| letzten Monate (CalendarValueHistory) nach                       |
//|   Common\Files\autogrid_calendar_dump.jsonl                      |
//| und beendet sich danach selbst. Eine JSON-Zeile je Ereignis.     |
//| Zeiten: Epoche in SERVERZEIT (wie die Kerzenzeiten von MT5),     |
//| dazu "time_str" (Server). Die erste Zeile ist ein Kopf mit        |
//| Server-/GMT-Zeit. Zahlen sind schon durch 10^6 geteilt.          |
//| Der Live-Dienst AutoGridCalendar.mq5 bleibt unberuehrt.           |
//| Nur lesend, kein Handel. Ordner/Datei sind keine Geheimnisse.     |
//+------------------------------------------------------------------+
#property service
#property strict

input datetime FromTime = D'2024-10-01 00:00';
input string   FileName = "autogrid_calendar_dump.jsonl";

string Q(const string s)
  {
   string r = "";
   int n = StringLen(s);
   for(int i = 0; i < n; i++)
     {
      ushort c = StringGetCharacter(s, i);
      if(c == '\\')
         r += "\\\\";
      else if(c == '"')
         r += "\\\"";
      else if(c < 0x20)
         r += " ";
      else
         r += ShortToString(c);
     }
   return "\"" + r + "\"";
  }

string Num(const bool has, const double v)
  {
   return has ? DoubleToString(v, 8) : "null";
  }

string Tail(const string s, const string prefix)
  {
   string r = s;
   StringReplace(r, prefix, "");
   StringToLower(r);
   return r;
  }

void OnStart()
  {
   int h = FileOpen(FileName, FILE_WRITE | FILE_TXT | FILE_ANSI | FILE_COMMON, 0, CP_UTF8);
   if(h == INVALID_HANDLE)
     {
      Print("AutoGridCalendarDump: Datei nicht zu oeffnen, Fehler ", GetLastError());
      return;
     }
   datetime now_srv = TimeTradeServer();
   FileWriteString(h, "{\"header\":true,\"time_trade_server\":" + IntegerToString((long)now_srv) +
                   ",\"time_gmt\":" + IntegerToString((long)TimeGMT()) +
                   ",\"from\":" + IntegerToString((long)FromTime) + "}\n");

   int total_all = 0, written = 0, err_hist = 0, err_ev = 0, err_co = 0;
   // Monatsweise abfragen (kleinere Antworten)
   datetime start = FromTime;
   while(start < now_srv && !IsStopped())
     {
      MqlDateTime dt;
      TimeToStruct(start, dt);
      dt.mon++;
      if(dt.mon > 12)
        {
         dt.mon = 1;
         dt.year++;
        }
      datetime end = StructToTime(dt);
      if(end > now_srv)
         end = now_srv;
      MqlCalendarValue values[];
      ResetLastError();
      int total = CalendarValueHistory(values, start, end);
      if(total < 0)
        {
         err_hist = GetLastError();
         total = 0;
        }
      total_all += total;
      for(int i = 0; i < total; i++)
        {
         MqlCalendarEvent ev;
         if(!CalendarEventById(values[i].event_id, ev))
           {
            err_ev++;
            continue;
           }
         MqlCalendarCountry co;
         if(!CalendarCountryById(ev.country_id, co))
           {
            err_co++;
            continue;
           }
         string imp = "none";
         if(ev.importance == CALENDAR_IMPORTANCE_LOW)
            imp = "low";
         else if(ev.importance == CALENDAR_IMPORTANCE_MODERATE)
            imp = "moderate";
         else if(ev.importance == CALENDAR_IMPORTANCE_HIGH)
            imp = "high";
         string impact = "none";
         if(values[i].impact_type == CALENDAR_IMPACT_POSITIVE)
            impact = "positive";
         else if(values[i].impact_type == CALENDAR_IMPACT_NEGATIVE)
            impact = "negative";
         string line = "{\"value_id\":" + IntegerToString((long)values[i].id) +
                       ",\"event_id\":" + IntegerToString((long)values[i].event_id) +
                       ",\"event_code\":" + Q(ev.event_code) +
                       ",\"title\":" + Q(ev.name) +
                       ",\"country\":" + Q(co.code) +
                       ",\"currency\":" + Q(co.currency) +
                       ",\"importance\":" + Q(imp) +
                       ",\"time\":" + IntegerToString((long)values[i].time) +
                       ",\"time_str\":" + Q(TimeToString(values[i].time, TIME_DATE | TIME_MINUTES)) +
                       ",\"period\":" + IntegerToString((long)values[i].period) +
                       ",\"time_mode\":" + Q(Tail(EnumToString(ev.time_mode), "CALENDAR_TIMEMODE_")) +
                       ",\"sector\":" + Q(Tail(EnumToString(ev.sector), "CALENDAR_SECTOR_")) +
                       ",\"unit\":" + Q(Tail(EnumToString(ev.unit), "CALENDAR_UNIT_")) +
                       ",\"multiplier\":" + Q(Tail(EnumToString(ev.multiplier), "CALENDAR_MULTIPLIER_")) +
                       ",\"actual\":" + Num(values[i].HasActualValue(), values[i].GetActualValue()) +
                       ",\"forecast\":" + Num(values[i].HasForecastValue(), values[i].GetForecastValue()) +
                       ",\"prev\":" + Num(values[i].HasPreviousValue(), values[i].GetPreviousValue()) +
                       ",\"revised_prev\":" + Num(values[i].HasRevisedValue(), values[i].GetRevisedValue()) +
                       ",\"impact_type\":" + Q(impact) + "}\n";
         FileWriteString(h, line);
         written++;
        }
      start = end;
     }
   FileWriteString(h, "{\"footer\":true,\"total\":" + IntegerToString(total_all) +
                   ",\"written\":" + IntegerToString(written) +
                   ",\"err_history\":" + IntegerToString(err_hist) +
                   ",\"err_event\":" + IntegerToString(err_ev) +
                   ",\"err_country\":" + IntegerToString(err_co) + "}\n");
   FileClose(h);
   Print("AutoGridCalendarDump: fertig, ", written, " Ereignisse nach Common\\Files\\", FileName);
  }
//+------------------------------------------------------------------+
