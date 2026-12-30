import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Shell } from './components/Shell.js';
import './index.css';
import { CreateRoom } from './pages/CreateRoom.js';
import { Expired } from './pages/Expired.js';
import { JoinRoom } from './pages/JoinRoom.js';
import { Landing } from './pages/Landing.js';
import { Room } from './pages/Room.js';
import { RoomCreated } from './pages/RoomCreated.js';
import { Security } from './pages/Security.js';
import { Enroll, SignIn } from './pages/SignIn.js';
import { VerifyTimeline } from './pages/VerifyTimeline.js';
import { SessionProvider } from './services/session.js';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/room" element={<Room />} />
          <Route path="*" element={
            <Shell>
              <Routes>
                <Route path="/" element={<Landing />} />
                <Route path="/create" element={<CreateRoom />} />
                <Route path="/join" element={<JoinRoom />} />
                <Route path="/created" element={<RoomCreated />} />
                <Route path="/security" element={<Security />} />
                <Route path="/signin" element={<SignIn />} />
                <Route path="/enroll" element={<Enroll />} />
                <Route path="/verify" element={<VerifyTimeline />} />
                <Route path="/expired" element={<Expired />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Shell>
          } />
        </Routes>
      </BrowserRouter>
    </SessionProvider>
  </StrictMode>,
);
