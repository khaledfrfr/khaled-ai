import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleGenAI, Chat, Modality } from "@google/genai";

type Source = {
    uri: string;
    title: string;
};

type MessageType = {
    id: number;
    role: 'user' | 'model';
    text: string;
    imageUrl?: string;
    videoUrl?: string;
    sources?: Source[];
    youtubeVideo?: {
        url: string;
        thumbnailUrl: string;
        title: string;
    };
    isError?: boolean;
    isGenerating?: boolean;
};

const ErrorToast = ({ message, onClose }: { message: string, onClose: () => void }) => (
    <div className="error-toast">
        <span className="material-symbols-outlined error-icon">error</span>
        <p>{message}</p>
        <button onClick={onClose} className="icon-button close-toast-button">
            <span className="material-symbols-outlined">close</span>
        </button>
    </div>
);

const ImageViewerModal = ({ imageUrl, onClose }: { imageUrl: string, onClose: () => void }) => (
    <div className="image-viewer-overlay" onClick={onClose}>
        <div className="image-viewer-content" onClick={(e) => e.stopPropagation()}>
            <img src={imageUrl} alt="Enlarged view" />
            <button onClick={onClose} className="icon-button image-viewer-close-button">
                <span className="material-symbols-outlined">close</span>
            </button>
        </div>
    </div>
);

const FormattedTextMessage = ({ text, sources }: { text: string, sources?: Source[] }) => {
    if (!sources || sources.length === 0) {
        return <p>{text}</p>;
    }

    const parts = text.split(/(\[\d+\])/g);

    return (
        <p>
            {parts.map((part, index) => {
                const match = part.match(/\[(\d+)\]/);
                if (match) {
                    const sourceIndex = parseInt(match[1], 10) - 1;
                    if (sourceIndex >= 0 && sourceIndex < sources.length) {
                        return (
                            <sup key={index} className="citation-link">
                                <a href={`#source-${sourceIndex}`} onClick={(e) => {
                                    e.preventDefault();
                                    document.getElementById(`source-${sourceIndex}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                }}>{part}</a>
                            </sup>
                        );
                    }
                }
                return part;
            })}
        </p>
    );
};


const App = () => {
    const [messages, setMessages] = useState<MessageType[]>([
      { id: Date.now(), role: 'model', text: 'أهلاً بك! أنا مساعدك الذكي خالد. كيف يمكنني إبهارك اليوم؟ 🚀' }
    ]);
    const [input, setInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isImprovingPrompt, setIsImprovingPrompt] = useState(false);
    const [ai, setAi] = useState<GoogleGenAI | null>(null);
    const [selectedImage, setSelectedImage] = useState<{ file: File; base64: string } | null>(null);
    const [globalError, setGlobalError] = useState<string | null>(null);
    const [viewingImageUrl, setViewingImageUrl] = useState<string | null>(null);
    
    const chatRef = useRef<Chat | null>(null);
    const chatHistoryRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    
    const systemInstruction = 'أنت مساعد الذكاء الاصطناعي خالد. يجب أن تكون ردودك جذابة وشبيهة بالبشر ومبدعة. استخدم الرموز التعبيرية لإضافة طابع شخصي على إجاباتك. عند تقديم معلومات من الويب، يجب عليك ذكر مصادرك باستخدام استشهادات مرقمة مضمنة مثل [1]، [2]، إلخ. إذا وجدت مقطع فيديو ذا صلة على يوتيوب بين مصادر البحث الخاصة بك، فقم بإبرازه. لغتك الأساسية هي العربية.';

    useEffect(() => {
      try {
        const genAI = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
        setAi(genAI);
        chatRef.current = genAI.chats.create({
            model: 'gemini-2.5-flash',
            config: {
                systemInstruction: systemInstruction,
                tools: [{googleSearch: {}}],
            },
        });
      } catch (error) {
        console.error("Failed to initialize GoogleGenAI:", error);
        setGlobalError('خطأ: تعذر تهيئة نموذج الذكاء الاصطناعي.');
        setMessages(prev => [...prev, { id: Date.now(), role: 'model', text: 'يرجى التحقق من مفتاح API الخاص بك.', isError: true }]);
      }
    }, []);

    useEffect(() => {
        chatHistoryRef.current?.scrollTo({ top: chatHistoryRef.current.scrollHeight, behavior: 'smooth' });
    }, [messages]);
    
    useEffect(() => {
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
        }
    }, [input]);
    
    const handleNewChat = () => {
        if (ai) {
            chatRef.current = ai.chats.create({
                model: 'gemini-2.5-flash',
                config: {
                    systemInstruction: systemInstruction,
                    tools: [{googleSearch: {}}],
                },
            });
            setMessages([{ id: Date.now(), role: 'model', text: 'أهلاً بك! أنا مساعدك الذكي خالد. كيف يمكنني إبهارك اليوم؟ 🚀' }]);
            setInput('');
            setSelectedImage(null);
            setIsLoading(false);
            setGlobalError(null);
        }
    };

    const fileToBase64 = (file: File): Promise<string> =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => resolve((reader.result as string).split(',')[1]);
        reader.onerror = (error) => reject(error);
      });

    const handleStreamChat = async (prompt: string) => {
        if (!chatRef.current) return;

        const messageId = Date.now();
        setMessages(prev => [...prev, { id: messageId, role: 'model', text: '', isGenerating: true }]);

        try {
            const responseStream = await chatRef.current.sendMessageStream({ message: prompt });
            let modelResponse = '';
            const sources: Source[] = [];
            let firstChunk = true;
            let youtubeVideo: MessageType['youtubeVideo'] = undefined;


            for await (const chunk of responseStream) {
                if (firstChunk) {
                    setMessages(prev => prev.map(msg => msg.id === messageId ? { ...msg, isGenerating: false } : msg));
                    firstChunk = false;
                }
                modelResponse += chunk.text;
                
                const newSources = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks
                    ?.map(c => c.web)
                    .filter((web): web is Source => web !== undefined && web.uri !== undefined && web.title !== undefined) || [];

                if (newSources.length > 0) {
                    newSources.forEach(ns => {
                        if (!sources.some(s => s.uri === ns.uri)) {
                            sources.push(ns);
                        }
                    });

                    if (!youtubeVideo) {
                        const potentialYoutubeSourceIndex = sources.findIndex(s => s.uri.includes('youtube.com/watch'));
                        if (potentialYoutubeSourceIndex !== -1) {
                            const youtubeSource = sources[potentialYoutubeSourceIndex];
                            try {
                                const url = new URL(youtubeSource.uri);
                                const videoId = url.searchParams.get('v');
                                if (videoId) {
                                    youtubeVideo = {
                                        url: youtubeSource.uri,
                                        thumbnailUrl: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
                                        title: youtubeSource.title,
                                    };
                                    sources.splice(potentialYoutubeSourceIndex, 1);
                                }
                            } catch (e) {
                                console.error("Invalid YouTube URL:", youtubeSource.uri);
                            }
                        }
                    }
                }
                
                setMessages(prev => prev.map(msg => 
                    msg.id === messageId ? { 
                        ...msg, 
                        text: modelResponse, 
                        sources: sources.length > 0 ? [...sources] : undefined,
                        youtubeVideo: youtubeVideo
                    } : msg
                ));
            }
        } catch (error) {
            console.error("Error sending message:", error);
            const errorMessage = error instanceof Error ? error.message : 'عذرًا، واجهت خطأ.';
            setGlobalError('حدث خطأ أثناء إرسال الرسالة. يرجى المحاولة مرة أخرى.');
            setMessages(prev => prev.map(msg => 
                msg.id === messageId 
                ? { ...msg, text: errorMessage, isError: true, isGenerating: false } 
                : msg
            ));
        }
    };
    
    const handleGenerateImage = async (prompt: string) => {
        if (!ai) return;
        const messageId = Date.now();
        setMessages(prev => [...prev, { id: messageId, role: 'model', text: `جارٍ إنشاء صورة لـ: ${prompt}...`, isGenerating: true }]);
        try {
            const response = await ai.models.generateImages({
                model: 'imagen-4.0-generate-001',
                prompt: prompt,
                config: { numberOfImages: 1, outputMimeType: 'image/jpeg' },
            });
            const base64ImageBytes: string = response.generatedImages[0].image.imageBytes;
            const imageUrl = `data:image/jpeg;base64,${base64ImageBytes}`;
            setMessages(prev => prev.map(msg =>
                msg.id === messageId
                ? { ...msg, text: prompt, imageUrl, isGenerating: false }
                : msg
            ));
        } catch(error) {
            console.error("Error generating image:", error);
            setGlobalError('فشل إنشاء الصورة. يرجى المحاولة مرة أخرى.');
            setMessages(prev => prev.map(msg =>
                msg.id === messageId
                ? { ...msg, text: 'عذرًا، فشلت في إنشاء الصورة.', isError: true, isGenerating: false }
                : msg
            ));
        }
    };
    
    const handleEditImage = async (prompt: string, imageFile: File) => {
        if (!ai) return;
        const messageId = Date.now();
        setMessages(prev => [...prev, { id: messageId, role: 'model', text: 'جارٍ تعديل الصورة...', isGenerating: true }]);
        try {
            const base64Data = await fileToBase64(imageFile);
            const response = await ai.models.generateContent({
                model: 'gemini-2.5-flash-image-preview',
                contents: {
                    parts: [
                        { inlineData: { data: base64Data, mimeType: imageFile.type } },
                        { text: prompt },
                    ],
                },
                config: {
                    responseModalities: [Modality.IMAGE, Modality.TEXT],
                },
            });
            
            const parts = response.candidates?.[0]?.content?.parts ?? [];
            let editedText = '';
            let editedImageUrl = '';

            for (const part of parts) {
                if (part.text) {
                    editedText += part.text;
                } else if (part.inlineData) {
                    editedImageUrl = `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`;
                }
            }

            if (!editedImageUrl) {
                throw new Error(editedText || "فشل تعديل الصورة: لم يتم إرجاع صورة من النموذج.");
            }
            
            setMessages(prev => prev.map(msg =>
                msg.id === messageId
                ? { ...msg, text: editedText || 'تم تعديل الصورة.', imageUrl: editedImageUrl, isGenerating: false }
                : msg
            ));
        } catch (error) {
            console.error("Error editing image:", error);
            const errorMessage = error instanceof Error ? error.message : "عذرًا، فشلت في تعديل الصورة.";
            setGlobalError('فشل تعديل الصورة. يرجى المحاولة مرة أخرى.');
            setMessages(prev => prev.map(msg =>
                msg.id === messageId
                ? { ...msg, text: errorMessage, isError: true, isGenerating: false }
                : msg
            ));
        }
    };
    
    const fetchWithRetry = async (url: string, retries = 3, delay = 2000): Promise<Response> => {
        for (let i = 0; i < retries; i++) {
            try {
                const response = await fetch(url);
                if (response.ok) return response;

                const status = response.status;
                const statusText = response.statusText;

                if (status >= 400 && status < 500) {
                     const errorText = await response.text().catch(() => 'Could not read error body.');
                     throw new Error(`خطأ من العميل: ${status} ${statusText}. ${errorText}`);
                }

                 console.warn(`محاولة ${i + 1} فشلت مع الحالة ${status}. إعادة المحاولة بعد ${delay * (i + 1)}ms...`);
            } catch (error) {
                if (error instanceof Error && error.message.startsWith('خطأ من العميل')) {
                    throw error;
                }
                console.warn(`محاولة ${i + 1} فشلت بسبب خطأ في الشبكة. إعادة المحاولة...`, error);
            }
            if (i < retries - 1) {
                await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
            }
        }
        throw new Error(`فشل تحميل الفيديو بعد ${retries} محاولات. قد تكون هناك مشكلة في الشبكة أو في الخادم.`);
    };

    const handleGenerateVideo = async (prompt: string) => {
        if (!ai) return;

        const messageId = Date.now();
        setMessages(prev => [...prev, { 
            id: messageId,
            role: 'model', 
            text: `⏳ جارٍ إنشاء فيديو لـ: "${prompt}"...`,
            isGenerating: true,
        }]);

        try {
            let operation = await ai.models.generateVideos({
                model: 'veo-2.0-generate-001',
                prompt: prompt,
                config: { numberOfVideos: 1 }
            });

            while (!operation.done) {
                await new Promise(resolve => setTimeout(resolve, 10000));
                operation = await ai.operations.getVideosOperation({ operation: operation });
            }
            
            if (operation.error) {
                throw new Error(JSON.stringify(operation.error));
            }

            const downloadLink = operation.response?.generatedVideos?.[0]?.video?.uri;
            if (downloadLink) {
                const apiKey = process.env.API_KEY as string;
                const videoResponse = await fetchWithRetry(`${downloadLink}&key=${encodeURIComponent(apiKey)}`);
                const videoBlob = await videoResponse.blob();
                const videoUrl = URL.createObjectURL(videoBlob);
                
                setMessages(prev => prev.map(msg => 
                    msg.id === messageId 
                    ? { ...msg, text: prompt, videoUrl: videoUrl, isGenerating: false }
                    : msg
                ));
            } else {
                 throw new Error("لم يتم العثور على رابط تنزيل الفيديو بعد اكتمال العملية.");
            }

        } catch(error) {
            const technicalErrorMessage = error instanceof Error ? error.message : String(error);
            console.error("Error generating video:", technicalErrorMessage);

            let userFriendlyErrorMessage = `عذرًا، فشل طلب الفيديو. السبب: ${technicalErrorMessage}`;

            if (technicalErrorMessage.includes('RESOURCE_EXHAUSTED') || technicalErrorMessage.includes('quota exceeded')) {
                userFriendlyErrorMessage = 'عذرًا، لقد تم تجاوز حصة الاستخدام الخاصة بإنشاء الفيديو. يرجى مراجعة حدود حسابك في Google AI Studio.';
            }

            setGlobalError('فشل إنشاء الفيديو. يرجى التحقق من طلبك والمحاولة مرة أخرى.');
            setMessages(prev => prev.map(msg => 
                msg.id === messageId 
                ? { ...msg, text: userFriendlyErrorMessage, isError: true, isGenerating: false }
                : msg
            ));
        }
    };
    
    const handleImprovePrompt = async () => {
        if (!input.trim() || !ai || isImprovingPrompt) return;
    
        setIsImprovingPrompt(true);
        setGlobalError(null);
        try {
            const response = await ai.models.generateContent({
                model: 'gemini-2.5-flash',
                contents: input,
                config: {
                    systemInstruction: `You are an expert in writing prompts for generative AI image models. 
                    Rewrite the user's input to be more descriptive, vivid, and detailed. 
                    Focus on visual aspects like lighting, style, composition, and mood. 
                    Your response must ONLY be the rewritten prompt, with no extra text, greetings, or explanations.`
                }
            });
            setInput(response.text.trim());
            textareaRef.current?.focus();
        } catch (error) {
            console.error("Error improving prompt:", error);
            setGlobalError("عذرًا، فشل تحسين النص. يرجى المحاولة مرة أخرى.");
        } finally {
            setIsImprovingPrompt(false);
        }
    };

    const handleSendMessage = async () => {
        if ((!input.trim() && !selectedImage) || isLoading) return;
        
        const userMessageText = input;
        setMessages(prev => [...prev, {
             id: Date.now(),
             role: 'user', 
             text: userMessageText,
             imageUrl: selectedImage ? URL.createObjectURL(selectedImage.file) : undefined
        }]);
        setInput('');
        setIsLoading(true);
        setGlobalError(null);

        const currentSelectedImage = selectedImage;
        setSelectedImage(null);

        if (currentSelectedImage) {
            await handleEditImage(userMessageText, currentSelectedImage.file);
        } else {
            const imagePromptPrefix = "إنشاء صورة لـ";
            const videoPromptPrefix = "إنشاء فيديو لـ";
            if (userMessageText.trim().startsWith(imagePromptPrefix)) {
                const imagePrompt = userMessageText.trim().substring(imagePromptPrefix.length).trim();
                await handleGenerateImage(imagePrompt);
            } else if (userMessageText.trim().startsWith(videoPromptPrefix)) {
                const videoPrompt = userMessageText.trim().substring(videoPromptPrefix.length).trim();
                if (!videoPrompt) {
                    setMessages(prev => [...prev, {
                        id: Date.now(),
                        role: 'model',
                        text: 'لإنشاء فيديو، يرجى تقديم وصف بعد الأمر "إنشاء فيديو لـ".',
                        isError: true,
                    }]);
                    setIsLoading(false);
                    return;
                }
                await handleGenerateVideo(videoPrompt);
            } else {
                await handleStreamChat(userMessageText);
            }
        }

        setIsLoading(false);
    };

    const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
    
        try {
            const base64 = await fileToBase64(file);
            setSelectedImage({ file, base64 });
            textareaRef.current?.focus();
        } catch (error) {
            console.error("Error processing file for selection:", error);
            setGlobalError("تعذر معالجة الملف.");
        } finally {
            e.target.value = '';
        }
    };
    
    const handleQuickAction = (action: string) => {
        switch (action) {
            case 'generate_video':
                setInput('إنشاء فيديو لـ ');
                textareaRef.current?.focus();
                break;
            case 'attach_image':
                fileInputRef.current?.click();
                break;
            default:
                break;
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSendMessage();
        }
    };

    const handleDownloadImage = (imageUrl: string) => {
        const link = document.createElement('a');
        link.href = imageUrl;
        link.download = `khaled-ai-image-${Date.now()}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const handleStartReEdit = async (message: MessageType) => {
        if (!message.imageUrl) return;
        try {
            const response = await fetch(message.imageUrl);
            const blob = await response.blob();
            if (!blob.type.startsWith('image/')) {
                throw new Error('الملف الذي تم جلبه ليس صورة صالحة.');
            }
            const fileName = `re-edit_${Date.now()}.${blob.type.split('/')[1] || 'png'}`; 
            const file = new File([blob], fileName, { type: blob.type });
            const base64 = await fileToBase64(file);
            setSelectedImage({ file, base64 });
            textareaRef.current?.focus();
        } catch (error) {
            console.error("Failed to prepare image for re-editing:", error);
            setGlobalError("تعذر تحميل الصورة للتعديل.");
        }
    };

    return (
        <div className="app-container">
            <input 
                type="file" 
                ref={fileInputRef} 
                style={{ display: 'none' }} 
                accept="image/*"
                onChange={handleFileSelect}
            />
             {viewingImageUrl && <ImageViewerModal imageUrl={viewingImageUrl} onClose={() => setViewingImageUrl(null)} />}
            <div className="main-content">
                <Header onNewChat={handleNewChat} />
                {globalError && <ErrorToast message={globalError} onClose={() => setGlobalError(null)} />}
                <div className="chat-history" ref={chatHistoryRef}>
                    <div className="chat-history-inner">
                        {messages.map((msg) => (
                            <Message 
                                key={msg.id} 
                                message={msg}
                                onDownload={handleDownloadImage}
                                onEdit={handleStartReEdit}
                                onView={setViewingImageUrl}
                             />
                        ))}
                    </div>
                </div>
                <div className="input-area-container">
                    <div className="input-area">
                         {selectedImage ? (
                            <div className="image-preview">
                                <img src={URL.createObjectURL(selectedImage.file)} alt="Preview" />
                                <button onClick={() => setSelectedImage(null)} className="remove-image-button">
                                    <span className="material-symbols-outlined">close</span>
                                </button>
                            </div>
                        ) : (
                            <>
                                <button className="icon-button" onClick={() => handleQuickAction('attach_image')} aria-label="تحرير صورة (Nano Banana)">
                                    <span className="material-symbols-outlined">image</span>
                                </button>
                                 <button className="icon-button" onClick={() => handleQuickAction('generate_video')} aria-label="إنشاء فيديو (Veo)">
                                    <span className="material-symbols-outlined">movie</span>
                                </button>
                            </>
                        )}
                        <textarea
                            ref={textareaRef}
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={handleKeyDown}
                            placeholder="أرسل رسالة إلى Khaled Ai"
                            rows={1}
                        />
                        {selectedImage && input.trim().length > 0 && (
                            <button 
                                className="icon-button improve-prompt-button" 
                                onClick={handleImprovePrompt}
                                disabled={isImprovingPrompt || isLoading}
                                aria-label="تحسين النص"
                            >
                                {isImprovingPrompt 
                                    ? <div className="button-spinner"></div>
                                    : <span className="material-symbols-outlined">auto_awesome</span>
                                }
                            </button>
                        )}
                        <button className="icon-button send-button" onClick={handleSendMessage} disabled={isLoading || (!input.trim() && !selectedImage)}>
                            <span className="material-symbols-outlined">arrow_upward</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

const Header = ({ onNewChat }: { onNewChat: () => void }) => (
    <header className="header">
        <div className="header-title">
             <span className="material-symbols-outlined">auto_awesome</span>
             <h1>Khaled Ai</h1>
        </div>
        <button className="new-chat-button" onClick={onNewChat} aria-label="بدء محادثة جديدة">
            <span className="material-symbols-outlined">add</span>
            <span>محادثة جديدة</span>
        </button>
    </header>
);

type MessageProps = { 
    message: MessageType,
    onDownload: (imageUrl: string) => void,
    onEdit: (message: MessageType) => void,
    onView: (imageUrl: string) => void,
};

const Message: React.FC<MessageProps> = ({ message, onDownload, onEdit, onView }) => {
    const { role, text, isGenerating, imageUrl, videoUrl, sources, isError, youtubeVideo } = message;
    const hasMedia = imageUrl || videoUrl;
    const isVideoMessage = !!videoUrl;
    const hasTextContent = !!text && text.trim().length > 0;
    
    return (
    <div className={`message ${role}-message ${isError ? 'error-message' : ''}`}>
        <div className="avatar">
             {role === 'model' 
                ? <span className="material-symbols-outlined">auto_awesome</span> 
                : <span className="material-symbols-outlined">person</span>
            }
        </div>
        
        {isVideoMessage ? (
            <div className="message-media-container">
                 <div className="video-container">
                     <video src={videoUrl} controls className="message-video" />
                 </div>
                 <p className="media-caption">{text}</p>
            </div>
        ) : (
            <div className={`message-content ${hasMedia && !text ? 'media-only' : ''}`}>
                 {imageUrl && (
                    <div className="message-image-container">
                        <img src={imageUrl} alt={text || 'صورة مرسلة'} className="message-image" />
                        {role === 'model' && !isError && (
                            <div className="message-actions">
                                <button onClick={() => onDownload(imageUrl)} className="icon-button" aria-label="تنزيل الصورة">
                                    <span className="material-symbols-outlined">download</span>
                                </button>
                                <button onClick={() => onEdit(message)} className="icon-button" aria-label="تعديل الصورة">
                                    <span className="material-symbols-outlined">edit</span>
                                </button>
                                 <button onClick={() => onView(imageUrl)} className="icon-button" aria-label="تكبير الصورة">
                                    <span className="material-symbols-outlined">fullscreen</span>
                                </button>
                            </div>
                        )}
                    </div>
                )}
                
                {hasTextContent && <FormattedTextMessage text={text} sources={sources} />}

                {isGenerating && (
                     <div className="loading-indicator"><span></span><span></span><span></span></div>
                )}
                 {youtubeVideo && (
                    <div className="youtube-embed-container">
                        <a href={youtubeVideo.url} target="_blank" rel="noopener noreferrer" className="youtube-thumbnail-wrapper">
                            <img src={youtubeVideo.thumbnailUrl} alt={youtubeVideo.title} />
                            <div className="youtube-play-button">
                                <span className="material-symbols-outlined">play_arrow</span>
                            </div>
                        </a>
                        <div className="youtube-video-title">
                            <p>{youtubeVideo.title}</p>
                        </div>
                    </div>
                )}
                
                {sources && sources.length > 0 && (
                    <div className="sources-container">
                        <h3 className="sources-title">
                            <span className="material-symbols-outlined">travel_explore</span>
                            المصادر
                        </h3>
                        <ul className="sources-list">
                            {sources.map((source, i) => (
                                <li key={i} id={`source-${i}`} className="source-item">
                                    <a href={source.uri} target="_blank" rel="noopener noreferrer">{source.title || source.uri}</a>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>
        )}
    </div>
    );
};

const root = createRoot(document.getElementById('root')!);
root.render(<App />);